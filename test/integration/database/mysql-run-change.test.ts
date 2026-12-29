import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';

import { openMysql } from '@main/database/sql/mysql-driver.js';
import { MysqlSession } from '@main/database/sql/writing/mysql-session.js';
import { code, EXPIRED, openWriter, openWriterDirectly, REFUSED } from '@support/change-writers.js';
import { hasMysql, type MysqlSandbox } from '@support/mysql-fixture.js';
import { mysqlLogin, startMysqlToChange } from '@support/changing-mysql.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const LOGIN = mysqlLogin(33_982);

describe.skipIf(!hasMysql || !hasSshd)('Running one change in MySQL', () => {
  let mysql: MysqlSandbox;
  beforeAll(async () => {
    mysql = await startMysqlToChange(LOGIN.port);
  }, 90_000);
  afterAll(() => mysql.stop());

  async function rowsOf(sql: string): Promise<RowDataPacket[]> {
    const [rows] = await mysql.admin.query<RowDataPacket[]>(sql);
    return rows;
  }
  async function resetPeople(): Promise<void> {
    await mysql.admin.query(
      `DELETE FROM shop.people; INSERT INTO shop.people VALUES (1, 'Ana', 30, NULL), (2, 'Dan', 40, '')`,
    );
  }
  const query = (sql: string): { database: string; sql: string } => ({ database: 'shop', sql });
  const names = async (): Promise<unknown[]> =>
    (await rowsOf('SELECT name FROM shop.people ORDER BY id')).map((row): unknown => row.name);

  it('keeps it or undoes it, one at a time', async () => {
    await resetPeople();
    const { writer } = await openWriter(LOGIN);

    const first = await writer.runChange(query("UPDATE people SET name = 'x';"));
    expect(first.affectedRows).toBe(2);
    expect(await names()).toEqual(['Ana', 'Dan']);
    await expect(writer.runChange(query('DELETE FROM people WHERE id = 1'))).rejects.toThrow(/still waiting/);
    await writer.finishChange(first.changeId, false);
    expect(await names()).toEqual(['Ana', 'Dan']);
    await expect(writer.finishChange(first.changeId, true)).rejects.toThrow(EXPIRED);

    const second = await writer.runChange(query("UPDATE people SET name = 'x' WHERE id = 1"));
    await writer.finishChange(second.changeId, true);
    expect(await names()).toEqual(['x', 'Dan']);
  });

  it('is strict, and stays usable after a failure', async () => {
    await resetPeople();
    const { writer } = await openWriter(LOGIN);

    await expect(writer.runChange(query("UPDATE people SET name = 'much too long'"))).rejects.toThrow(REFUSED);
    const { changeId } = await writer.runChange(query("UPDATE people SET name = 'ok' WHERE id = 2"));
    await writer.finishChange(changeId, true);

    expect(await names()).toEqual(['Ana', 'ok']);
  });

  it('refuses what a rollback leaves behind', async () => {
    const { writer } = await openWriter(LOGIN);

    for (const sql of [
      "INSERT INTO old_log VALUES (1, 'x')",
      'DELETE FROM `old_log` WHERE id = 1',
      'UPDATE log_view SET id = 2 WHERE id = 1',
      'UPDATE watched SET n = 1 WHERE id = 1',
      'UPDATE people SET age = add_log(5) WHERE id = 1',
      'DROP TABLE people',
      "UPDATE people SET name = 'a' WHERE id = 1; DROP TABLE people",
      'DELETE FROM people WHERE id = 1 /*! OR 1 */',
      'UPDATE performance_schema.setup_actors SET ENABLED = 1 WHERE 1',
    ]) {
      await expect(writer.assertCanUndo(query(sql)), sql).rejects.toThrow(REFUSED);
      await expect(writer.runChange(query(sql)), sql).rejects.toThrow(REFUSED);
    }
    await expect(writer.assertCanUndo({ database: null, sql: 'DELETE FROM shop.old_log' })).rejects.toThrow(REFUSED);
    expect(await writer.assertCanUndo(query('DELETE FROM people'))).toEqual({ changesEveryRow: true });
    expect(await rowsOf('SELECT * FROM shop.old_log')).toEqual([]);
  });

  it('is undone when its time is over', async () => {
    await resetPeople();
    const { writer } = openWriterDirectly(LOGIN, { statementMilliseconds: 5000, pendingMilliseconds: 200 });

    const { changeId } = await writer.runChange(query("UPDATE people SET name = 'x'"));
    await mysql.admin.query(`UPDATE shop.people SET age = 50 WHERE id = 1`);

    await expect(writer.finishChange(changeId, true)).rejects.toThrow(EXPIRED);
    expect(await names()).toEqual(['Ana', 'Dan']);
  });

  it('is undone when the clock is past its time, although the timer slept', async () => {
    await resetPeople();
    const { writer } = await openWriter(LOGIN);
    const { changeId } = await writer.runChange(query("UPDATE people SET name = 'x'"));
    const later = Date.now() + 61_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later);
    onTestFinished(() => {
      clock.mockRestore();
    });

    await expect(writer.finishChange(changeId, true)).rejects.toThrow(EXPIRED);

    await mysql.admin.query('UPDATE shop.people SET age = 50 WHERE id = 1');
    expect(await names()).toEqual(['Ana', 'Dan']);
  });

  it('is stopped on the server when it takes too long', async () => {
    await resetPeople();
    const { writer } = openWriterDirectly(LOGIN, { statementMilliseconds: 500, pendingMilliseconds: 5000 });

    await expect(writer.runChange(query('UPDATE people SET age = age + SLEEP(20)'))).rejects.toThrow(/took too long/);
    await writer.dispose();

    expect(
      await rowsOf(
        "SELECT ID FROM information_schema.PROCESSLIST WHERE INFO LIKE '%SLEEP(20)%' AND ID <> CONNECTION_ID()",
      ),
    ).toEqual([]);
    await mysql.admin.query('UPDATE shop.people SET age = 1 WHERE id = 1');
  });

  it('notices when the server ended the transaction by itself', async () => {
    const { options } = openWriterDirectly(LOGIN);
    const connection = await openMysql(await options.openStream(), options.login);
    onTestFinished(() => {
      connection.destroy();
    });
    const session = new MysqlSession(connection, 'shop');
    await session.begin();
    await session.assertStillOpen();

    await session.run('ROLLBACK');

    await expect(session.assertStillOpen()).rejects.toThrow(REFUSED);
  });

  it('vanishes from the server together with the app', async () => {
    await resetPeople();
    const { writer, streams } = openWriterDirectly(LOGIN);
    const { changeId } = await writer.runChange(query("UPDATE people SET name = 'x'"));

    for (const stream of streams) stream.destroy();
    await mysql.admin.query(`UPDATE shop.people SET age = 50 WHERE id = 1`);

    await expect(writer.finishChange(changeId, true)).rejects.toThrow(EXPIRED);
    expect(await names()).toEqual(['Ana', 'Dan']);
  });

  it('vanishes when SSH is lost, or the login is closed', async () => {
    await resetPeople();
    const lost = await openWriter(LOGIN);
    await lost.writer.runChange(query("UPDATE people SET name = 'x'"));
    lost.loseConnection();
    await mysql.admin.query(`UPDATE shop.people SET age = 50 WHERE id = 1`);

    const closed = await openWriter(LOGIN);
    await closed.writer.runChange(query("UPDATE people SET name = 'x'"));
    await closed.writer.dispose();
    await mysql.admin.query(`UPDATE shop.people SET age = 51 WHERE id = 1`);
    await expect(closed.writer.runChange(query("UPDATE people SET name = 'x'"))).rejects.toThrow(
      code('DATABASE_CLOSED'),
    );

    expect(await names()).toEqual(['Ana', 'Dan']);
  });

  it('is not reported as kept when the server ended the connection', async () => {
    await resetPeople();
    const { writer } = openWriterDirectly(LOGIN);
    const { changeId } = await writer.runChange(query("UPDATE people SET name = 'x'"));

    const open = await rowsOf('SELECT trx_mysql_thread_id AS id FROM information_schema.INNODB_TRX');
    for (const { id } of open) await mysql.admin.query(`KILL ${String(id)}`);

    await expect(writer.finishChange(changeId, true)).rejects.toThrow();
    expect(await names()).toEqual(['Ana', 'Dan']);
  });
});
