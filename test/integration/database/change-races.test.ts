import { setTimeout as delay } from 'node:timers/promises';

import type { RowDataPacket } from 'mysql2/promise';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openWriterDirectly } from '@support/change-writers.js';
import { mysqlLogin, startMysqlToChange } from '@support/changing-mysql.js';
import { postgresLogin, startPostgresToChange } from '@support/changing-postgres.js';
import { hasMysql, type MysqlSandbox } from '@support/mysql-fixture.js';
import { hasPostgres, type PostgresSandbox } from '@support/postgres-fixture.js';

const MYSQL = mysqlLogin(34_104);
const POSTGRES = postgresLogin(34_105);
const LIMITS = { statementMilliseconds: 5000, pendingMilliseconds: 120 };
const ROUNDS = 24;

type Writer = ReturnType<typeof openWriterDirectly>['writer'];

/**
 * "Keep" arrives around the very moment at which the time is over. Whatever the answer is, it has to be
 * true: kept means that the value is there, and everything else means that it is not.
 */
async function raceKeepAgainstTheClock(writer: Writer, read: () => Promise<number>, reset: () => Promise<void>) {
  const lies: string[] = [];
  let kept = 0;
  for (let round = 0; round < ROUNDS; round += 1) {
    await reset();
    const change = await writer.runChange({
      database: 'shop',
      sql: `UPDATE people SET age = ${round + 50} WHERE id = 1`,
    });
    // The first few are early enough even on a slow computer.
    const offset = round < 4 ? -90 : round - 14;
    await delay(LIMITS.pendingMilliseconds + offset);
    const answers = await Promise.allSettled([
      writer.finishChange(change.changeId, true),
      writer.finishChange(change.changeId, false),
      writer.finishChange(change.changeId, true),
    ]);
    const saidKept = answers[0].status === 'fulfilled' || answers[2].status === 'fulfilled';
    const saidUndone = answers[1].status === 'fulfilled';
    await delay(60);
    const age = await read();
    if (saidKept) kept += 1;
    if (saidKept && saidUndone) lies.push(`round ${round}: both kept and undone`);
    if (saidKept !== (age === round + 50)) lies.push(`round ${round}: said kept=${saidKept}, age is ${age}`);
    // The next one must not be blocked by what is left of this one.
    const next = await writer.runChange({ database: 'shop', sql: 'UPDATE people SET age = 99 WHERE id = 1' });
    await writer.finishChange(next.changeId, false);
  }
  return { lies, kept };
}

describe.skipIf(!hasMysql)('races in MySQL', () => {
  let mysql: MysqlSandbox;
  beforeAll(async () => {
    mysql = await startMysqlToChange(MYSQL.port);
  }, 120_000);
  afterAll(() => mysql.stop());

  it('never says something untrue when Keep, Undo and the clock meet', async () => {
    const { writer } = openWriterDirectly(MYSQL, LIMITS);
    const { lies, kept } = await raceKeepAgainstTheClock(
      writer,
      async () =>
        Number((await mysql.admin.query<RowDataPacket[]>('SELECT age FROM shop.people WHERE id = 1'))[0][0]?.age),
      async () => {
        await mysql.admin.query(`REPLACE INTO shop.people VALUES (1, 'Ana', 30, NULL)`);
      },
    );
    expect(lies).toEqual([]);
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(ROUNDS);
  }, 120_000);
});

describe.skipIf(!hasPostgres)('races in PostgreSQL', () => {
  let postgres: PostgresSandbox;
  let admin: pg.Client;
  beforeAll(async () => {
    ({ postgres, admin } = await startPostgresToChange(POSTGRES.port));
  }, 120_000);
  afterAll(async () => {
    await admin.end();
    await postgres.stop();
  });

  it('never says something untrue when Keep, Undo and the clock meet', async () => {
    const { writer } = openWriterDirectly(POSTGRES, LIMITS);
    const { lies, kept } = await raceKeepAgainstTheClock(
      writer,
      async () => Number((await admin.query<{ age: number }>('SELECT age FROM people WHERE id = 1')).rows[0]?.age),
      async () => {
        await admin.query(`DELETE FROM people; INSERT INTO people VALUES (1, 'Ana', 30, NULL)`);
      },
    );
    expect(lies).toEqual([]);
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(ROUNDS);
  }, 120_000);
});
