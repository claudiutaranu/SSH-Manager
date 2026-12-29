import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openWriter, REFUSED } from '@support/change-writers.js';
import { postgresLogin, startPostgresToChange } from '@support/changing-postgres.js';
import { openDatabases } from '@support/database-sandbox.js';
import { hasPostgres, type PostgresSandbox } from '@support/postgres-fixture.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const LOGIN = postgresLogin(34_102);
const table = (name: string): { database: string; table: string } => ({ database: 'shop', table: name });
const query = (sql: string): { database: string; sql: string } => ({ database: 'shop', sql });

describe.skipIf(!hasPostgres || !hasSshd)('attacks on PostgreSQL', () => {
  let postgres: PostgresSandbox;
  let admin: pg.Client;
  beforeAll(async () => {
    ({ postgres, admin } = await startPostgresToChange(LOGIN.port));
    await admin.query(`
      CREATE TABLE big (id int PRIMARY KEY, txt text, n int);
      CREATE TABLE parents (id int PRIMARY KEY, n int);
      CREATE TABLE kids (id int PRIMARY KEY, parent_id int REFERENCES parents ON UPDATE CASCADE);
      CREATE TABLE parts (id int, region text, n int, PRIMARY KEY (id, region)) PARTITION BY LIST (region);
      CREATE TABLE parts_a PARTITION OF parts FOR VALUES IN ('a');
      CREATE TABLE parts_b PARTITION OF parts FOR VALUES IN ('b');
      CREATE TABLE ckeys (id char(5) PRIMARY KEY, n int);
      CREATE TABLE nkeys (id numeric PRIMARY KEY, n int);
      CREATE TABLE spans (id int PRIMARY KEY, span interval, small smallint);
      CREATE SEQUENCE counter;
    `);
  }, 120_000);
  afterAll(async () => {
    await admin.end();
    await postgres.stop();
  });
  const rowsOf = async (sql: string): Promise<unknown[]> => (await admin.query<pg.QueryResultRow>(sql)).rows;

  it('does not delete a row whose long text someone else changed since it was read', async () => {
    await admin.query(`INSERT INTO big VALUES (1, repeat('a', 30000), 1)`);
    const { writer, databases, ref } = await openWriter(LOGIN);
    const page = await databases.rows({ ...ref, ...table('big'), page: 0, sort: null });
    expect(page.shortenedCells).toEqual([[0, 1]]);
    await admin.query(`UPDATE big SET txt = 'now something that matters' WHERE id = 1`);

    await writer
      .saveChanges(table('big'), [
        { type: 'delete', key: { id: '1' }, before: { id: '1', txt: page.rows[0]?.[1] ?? null, n: '1' } },
      ])
      .catch(() => undefined);

    expect(await rowsOf('SELECT id FROM big')).toHaveLength(1);
  });

  it('changes and deletes a row with long values that nobody else touched', async () => {
    await admin.query(`CREATE TABLE heavy (id int PRIMARY KEY, txt text, raw bytea, n int)`);
    await admin.query(`INSERT INTO heavy VALUES (1, REPEAT('é', 30000), decode(repeat('ab', 30000), 'hex'), 1)`);
    const { writer, databases, ref } = await openWriter(LOGIN);
    const seen = async (): Promise<Record<string, string | null>> => {
      const { columns, rows } = await databases.rows({ ...ref, ...table('heavy'), page: 0, sort: null });
      return Object.fromEntries(columns.map(({ name }, index) => [name, rows[0]?.[index] ?? null]));
    };

    const key = { id: '1' };
    await writer.saveChanges(table('heavy'), [{ type: 'update', key, before: await seen(), after: { n: '2' } }]);
    expect(await rowsOf('SELECT n FROM heavy')).toEqual([{ n: 2 }]);
    await writer.saveChanges(table('heavy'), [{ type: 'delete', key, before: await seen() }]);

    expect(await rowsOf('SELECT n FROM heavy')).toEqual([]);
  });

  it('saves two rows of which one changes the other', async () => {
    await admin.query(`CREATE TABLE tree (id int PRIMARY KEY, parent int REFERENCES tree ON UPDATE CASCADE, n int)`);
    await admin.query(`INSERT INTO tree VALUES (1, NULL, 1), (2, 1, 2)`);
    const { writer } = await openWriter(LOGIN);

    await writer.saveChanges(table('tree'), [
      { type: 'update', key: { id: '1' }, before: { id: '1', parent: null, n: '1' }, after: { id: '50' } },
      { type: 'update', key: { id: '2' }, before: { id: '2', parent: '1', n: '2' }, after: { n: '9' } },
    ]);

    expect(await rowsOf('SELECT * FROM tree ORDER BY id')).toEqual([
      { id: 2, parent: 50, n: 9 },
      { id: 50, parent: null, n: 1 },
    ]);
  });

  it('shows in the review what is really run', async () => {
    const { writer } = await openWriter(LOGIN);
    const [statement = ''] = await writer.previewChanges(table('spans'), [
      { type: 'insert', values: { id: '1', span: '5', small: '1e2' } },
    ]);
    const asShown = await admin.query(`BEGIN; ${statement}`).then(
      () => 'accepted',
      () => 'refused',
    );
    await admin.query('ROLLBACK');
    const asRun = await writer
      .saveChanges(table('spans'), [{ type: 'insert', values: { id: '1', span: '5', small: '1e2' } }])
      .then(
        () => 'accepted',
        () => 'refused',
      );
    await writer.saveChanges(table('spans'), [{ type: 'insert', values: { id: '2', span: '5' } }]);
    expect(await rowsOf('SELECT span::text FROM spans WHERE id = 2')).toEqual([{ span: '00:00:05' }]);

    expect(statement).toContain(`'5'`);
    expect(asShown).toBe(asRun);
  });

  it('tells that a changed key changes rows of other tables too', async () => {
    await admin.query(`INSERT INTO parents VALUES (1, 1); INSERT INTO kids VALUES (1, 1)`);
    const { writer } = await openWriter(LOGIN);
    const { followers } = await writer.editableTable(table('parents'));

    await writer.saveChanges(table('parents'), [
      { type: 'update', key: { id: '1' }, before: { id: '1' }, after: { id: '50' } },
    ]);

    expect(await rowsOf('SELECT parent_id FROM kids')).toEqual([{ parent_id: 50 }]);
    expect(followers).toEqual([{ table: 'kids', columns: ['id'] }]);
  });

  // Known and written down in inspect-change.ts: what a function does besides is not undone.
  it('known limit: a sequence that a change moved stays moved after Undo', async () => {
    const { writer } = await openWriter(LOGIN);
    const change = await writer.runChange(query(`INSERT INTO keyless SELECT setval('counter', 500)`));
    await writer.finishChange(change.changeId, false);

    expect(await rowsOf('SELECT last_value::int FROM counter')).toEqual([{ last_value: 500 }]);
    expect(await rowsOf('SELECT * FROM keyless')).toEqual([]);
  });

  it('held: one change only, nothing hidden in it, and a question whenever no WHERE is at the top', async () => {
    await admin.query(`DELETE FROM people; INSERT INTO people VALUES (1, 'Ana', 30, NULL), (2, 'Dan', 40, '')`);
    const { writer } = await openWriter(LOGIN);

    for (const sql of [
      `INSERT INTO keyless SELECT 1 FROM query_to_xml('DELETE FROM people', true, true, '')`,
      `WITH d AS (DELETE FROM people RETURNING id) INSERT INTO keyless SELECT id FROM d`,
      `WITH d AS MATERIALIZED (DELETE FROM people RETURNING id) INSERT INTO keyless SELECT id FROM d`,
      `UPDATE people SET note = 'x' WHERE id = 1 -- y\r OR true`,
      `EXPLAIN ANALYZE DELETE FROM people`,
      `MERGE INTO people p USING people q ON p.id = q.id WHEN MATCHED THEN DELETE`,
      `DO $$ BEGIN DELETE FROM people; END $$`,
      `DELETE FROM people WHERE id = $1`,
      `INSERT INTO keyless VALUES (1); DROP TABLE keyless`,
      `CREATE TABLE zz (a int)`,
      `ALTER TABLE people ADD x int`,
      `(DELETE FROM people)`,
    ]) {
      await expect(writer.runChange(query(sql)), sql).rejects.toThrow(REFUSED);
    }
    for (const sql of [
      `UPDATE people SET note = E'a\\' WHERE id = 1 --' `,
      `UPDATE people SET note = $q$ WHERE $q$`,
      `UPDATE people SET note = (SELECT 'x' WHERE true)`,
      `DELETE FROM people /* WHERE */ -- WHERE`,
      `UPDATE people SET note = U&'WHERE'`,
    ]) {
      await expect(writer.assertCanUndo(query(sql)), sql).resolves.toEqual({ changesEveryRow: true });
    }
    expect(await rowsOf('SELECT count(*)::int AS people FROM people')).toEqual([{ people: 2 }]);
  });

  it('held: rows of inherited and partitioned tables, and keys that are padded or exact', async () => {
    await admin.query(`
      INSERT INTO child VALUES (7, 1); INSERT INTO parent VALUES (8, 1); INSERT INTO child VALUES (8, 2);
      INSERT INTO parts VALUES (1, 'a', 1); INSERT INTO ckeys VALUES ('ab', 1);
      INSERT INTO nkeys VALUES (1.50, 1), ('NaN', 2);`);
    const { writer } = await openWriter(LOGIN);

    await writer.saveChanges(table('parent'), [
      { type: 'update', key: { id: '7' }, before: { n: '1' }, after: { n: '9' } },
    ]);
    // The id 8 is in the table and in the one that inherits from it.
    for (const change of [
      { type: 'update' as const, key: { id: '8' }, before: { n: '1' }, after: { n: '9' } },
      { type: 'delete' as const, key: { id: '8' }, before: { id: '8', n: '1' } },
    ]) {
      await expect(writer.saveChanges(table('parent'), [change])).rejects.toThrow(REFUSED);
    }
    await writer.saveChanges(table('parts'), [
      { type: 'update', key: { id: '1', region: 'a' }, before: { region: 'a' }, after: { region: 'b' } },
    ]);
    await writer.saveChanges(table('ckeys'), [
      { type: 'update', key: { id: 'ab   ' }, before: { n: '1' }, after: { n: '9' } },
    ]);
    await writer.saveChanges(table('nkeys'), [
      { type: 'update', key: { id: '1.50' }, before: { n: '1' }, after: { n: '9' } },
      { type: 'delete', key: { id: 'NaN' }, before: { n: '2' } },
    ]);

    expect(await rowsOf('SELECT tableoid::regclass::text AS t, id, n FROM parent ORDER BY id, n')).toEqual([
      { t: 'child', id: 7, n: 9 },
      { t: 'parent', id: 8, n: 1 },
      { t: 'child', id: 8, n: 2 },
    ]);
    expect(await rowsOf('SELECT tableoid::regclass::text AS t FROM parts')).toEqual([{ t: 'parts_b' }]);
    expect(await rowsOf('SELECT n FROM ckeys')).toEqual([{ n: 9 }]);
    expect(await rowsOf('SELECT id::text, n FROM nkeys')).toEqual([{ id: '1.50', n: 9 }]);
  });

  it('held: a login that may not change is refused by every way in', async () => {
    const { databases, ref } = await openDatabases({ ...LOGIN, allowsChanges: false });

    for (const sql of [
      `SELECT setval('counter', 900)`,
      `COPY (SELECT 1) TO PROGRAM 'touch /tmp/ssh-manager-copy-ran'`,
      `SELECT query_to_xml('DELETE FROM people', true, true, '')`,
      `SELECT lo_create(0)`,
      `SELECT set_config('transaction_read_only', 'off', true), nextval('counter')`,
      `SET TRANSACTION READ WRITE`,
      `INSERT INTO keyless VALUES (5)`,
    ]) {
      await expect(databases.query({ ...ref, ...query(sql) }), sql).rejects.toThrow();
    }
    expect(() => databases.sqlWriterFor(ref)).toThrow(expect.objectContaining({ code: 'DATABASE_READ_ONLY' }));
    expect(await rowsOf('SELECT last_value::int FROM counter')).not.toEqual([{ last_value: 900 }]);
  });
});
