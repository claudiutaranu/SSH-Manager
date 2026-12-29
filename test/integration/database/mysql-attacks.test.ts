import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openWriter, REFUSED } from '@support/change-writers.js';
import { mysqlLogin, startMysqlToChange } from '@support/changing-mysql.js';
import { hasMysql, type MysqlSandbox } from '@support/mysql-fixture.js';
import { DB_PASSWORD } from '@support/shop-database.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const LOGIN = mysqlLogin(34_101);
/** May change rows, but may not see triggers: it has no TRIGGER privilege. */
const LIMITED = { ...LOGIN, username: 'limited' };
const table = (name: string): { database: string; table: string } => ({ database: 'shop', table: name });

describe.skipIf(!hasMysql || !hasSshd)('attacks on MySQL', () => {
  let mysql: MysqlSandbox;
  beforeAll(async () => {
    mysql = await startMysqlToChange(LOGIN.port);
    await mysql.admin.query(`
      USE shop;
      CREATE USER limited@'%' IDENTIFIED BY '${DB_PASSWORD}';
      GRANT SELECT, INSERT, UPDATE, DELETE ON shop.* TO limited@'%';
      CREATE TABLE big (id INT PRIMARY KEY, txt LONGTEXT, n INT);
      CREATE TABLE parents (id INT PRIMARY KEY, n INT);
      CREATE TABLE kids (id INT PRIMARY KEY, parent_id INT,
        FOREIGN KEY (parent_id) REFERENCES parents (id) ON UPDATE CASCADE ON DELETE RESTRICT);
      CREATE TABLE mem (id INT PRIMARY KEY, n INT) ENGINE = MEMORY;
      CREATE TABLE uniq (id INT PRIMARY KEY, u INT UNIQUE, n INT);
    `);
  }, 120_000);
  afterAll(() => mysql.stop());

  const rowsOf = async (sql: string): Promise<RowDataPacket[]> => (await mysql.admin.query<RowDataPacket[]>(sql))[0];
  const resetWatched = (): Promise<unknown> =>
    mysql.admin.query(`DELETE FROM shop.old_log; DELETE FROM shop.watched; INSERT INTO shop.watched VALUES (1, 0)`);

  // The trigger on `watched` writes to a MyISAM table. The app looks for such triggers in
  // information_schema.TRIGGERS, which shows nothing to a login without the TRIGGER privilege.
  it('says so when a trigger that the login cannot see kept something of an undone change', async () => {
    await resetWatched();
    const { writer } = await openWriter(LIMITED);

    const change = await writer.runChange({ database: 'shop', sql: 'UPDATE watched SET n = 77 WHERE id = 1' });
    await expect(writer.finishChange(change.changeId, false)).rejects.toThrow(/that part stayed/);

    expect(await rowsOf('SELECT * FROM shop.old_log')).not.toEqual([]);
    expect(await rowsOf('SELECT n FROM shop.watched')).toEqual([{ n: 0 }]);
  });

  it('does not claim that nothing stayed when such a trigger ran before a save that failed', async () => {
    await resetWatched();
    const { writer } = await openWriter(LIMITED);
    expect((await writer.editableTable(table('watched'))).obstacle).toBeNull();

    await expect(
      writer.saveChanges(table('watched'), [
        { type: 'update', key: { id: '1' }, before: { n: '0' }, after: { n: '5' } },
        { type: 'update', key: { id: '1' }, before: { n: '0' }, after: { n: 'many' } },
      ]),
    ).rejects.toThrow(/that part stayed/);
  });

  it('does not delete a row whose long text someone else changed since it was read', async () => {
    await mysql.admin.query(`DELETE FROM shop.big; INSERT INTO shop.big VALUES (1, REPEAT('a', 30000), 1)`);
    const { writer, databases, ref } = await openWriter(LOGIN);
    const page = await databases.rows({ ...ref, ...table('big'), page: 0, sort: null });
    expect(page.shortenedCells).toEqual([[0, 1]]);
    await mysql.admin.query(`UPDATE shop.big SET txt = 'now something that matters' WHERE id = 1`);

    await writer
      .saveChanges(table('big'), [
        { type: 'delete', key: { id: '1' }, before: { id: '1', txt: page.rows[0]?.[1] ?? null, n: '1' } },
      ])
      .catch(() => undefined);

    expect(await rowsOf('SELECT id FROM shop.big')).toHaveLength(1);
  });

  it('changes and deletes a row with long values that nobody else touched', async () => {
    await mysql.admin.query(`CREATE TABLE shop.heavy (id int PRIMARY KEY, txt LONGTEXT, raw LONGBLOB, n int)`);
    await mysql.admin.query(`INSERT INTO shop.heavy VALUES (1, REPEAT('é', 30000), REPEAT(X'ab', 30000), 1)`);
    const { writer, databases, ref } = await openWriter(LOGIN);
    const seen = async (): Promise<Record<string, string | null>> => {
      const { columns, rows } = await databases.rows({ ...ref, ...table('heavy'), page: 0, sort: null });
      return Object.fromEntries(columns.map(({ name }, index) => [name, rows[0]?.[index] ?? null]));
    };

    const key = { id: '1' };
    await writer.saveChanges(table('heavy'), [{ type: 'update', key, before: await seen(), after: { n: '2' } }]);
    expect(await rowsOf('SELECT n FROM shop.heavy')).toEqual([{ n: 2 }]);
    await writer.saveChanges(table('heavy'), [{ type: 'delete', key, before: await seen() }]);

    expect(await rowsOf('SELECT n FROM shop.heavy')).toEqual([]);
  });

  it('saves nothing in a row of which someone else changed another column', async () => {
    await mysql.admin.query(`DELETE FROM shop.big; INSERT INTO shop.big VALUES (2, 'mine', 1)`);
    const { writer } = await openWriter(LOGIN);
    await mysql.admin.query(`UPDATE shop.big SET txt = 'theirs' WHERE id = 2`);

    const saving = writer.saveChanges(table('big'), [
      { type: 'update', key: { id: '2' }, before: { id: '2', txt: 'mine', n: '1' }, after: { n: '2' } },
    ]);

    await expect(saving).rejects.toMatchObject({ code: 'DATABASE_ROW_CHANGED' });
  });

  it('tells that a changed key changes rows of other tables too', async () => {
    await mysql.admin.query(`DELETE FROM shop.kids; DELETE FROM shop.parents;
      INSERT INTO shop.parents VALUES (1, 1); INSERT INTO shop.kids VALUES (1, 1)`);
    const { writer } = await openWriter(LOGIN);
    const { followers } = await writer.editableTable(table('parents'));

    await writer.saveChanges(table('parents'), [
      { type: 'update', key: { id: '1' }, before: { id: '1' }, after: { id: '50' } },
    ]);

    expect(await rowsOf('SELECT parent_id FROM shop.kids')).toEqual([{ parent_id: 50 }]);
    expect(followers).toEqual([{ table: 'kids', columns: ['id'] }]);
  });

  it('tells when MySQL counts a replaced row twice', async () => {
    await mysql.admin.query(`DELETE FROM shop.uniq; INSERT INTO shop.uniq VALUES (1, 1, 1), (2, 2, 2)`);
    const { writer } = await openWriter(LOGIN);

    const change = await writer.runChange({ database: 'shop', sql: 'REPLACE INTO uniq VALUES (1, 1, 9)' });
    await writer.finishChange(change.changeId, false);

    expect(change).toMatchObject({ affectedRows: 2, countsTwice: true });
  });

  it('held: refuses what cannot be undone, and asks whenever no WHERE is at the top', async () => {
    await mysql.admin.query(`DELETE FROM shop.uniq; INSERT INTO shop.uniq VALUES (1, 1, 1), (2, 2, 2)`);
    const { writer } = await openWriter(LOGIN);
    const query = (sql: string): { database: string; sql: string } => ({ database: 'shop', sql });

    for (const sql of [
      'UPDATE mem SET n = 1 WHERE id = 1',
      'INSERT INTO uniq SELECT 5, 5, 5 INTO @x',
      'UPDATE uniq SET n = (SELECT 1 INTO @y) WHERE id = 1',
      "UPDATE uniq SET n = 1 WHERE id = 1 INTO OUTFILE '/tmp/ssh-manager-outfile'",
      'UPDATE uniq SET n = 3 WHERE id = 1; DELETE FROM uniq',
      'UPDATE uniq SET n = 3 WHERE id = 1 /*! OR 1 */',
      'TRUNCATE uniq',
    ]) {
      await expect(writer.runChange(query(sql)), sql).rejects.toThrow(REFUSED);
    }
    for (const sql of [
      'UPDATE uniq SET n = n',
      'DELETE uniq FROM uniq',
      'UPDATE uniq u, uniq v SET u.n = 1',
      'WITH c AS (SELECT 1) DELETE FROM uniq',
      'DELETE FROM uniq ORDER BY id LIMIT 1',
      'UPDATE uniq SET n = 1 /* WHERE */ -- WHERE\n # WHERE\n',
      'UPDATE uniq SET u = (SELECT 1 FROM DUAL WHERE 1 = 1)',
    ]) {
      await expect(writer.assertCanUndo(query(sql)), sql).resolves.toEqual({ changesEveryRow: true });
      const change = await writer.runChange(query(sql)).catch(() => null);
      if (change) await writer.finishChange(change.changeId, false);
    }
    expect(await rowsOf('SELECT * FROM shop.uniq ORDER BY id')).toEqual([
      { id: 1, u: 1, n: 1 },
      { id: 2, u: 2, n: 2 },
    ]);
  });
});
