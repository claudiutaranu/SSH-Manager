import { readdir } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { RowDataPacket } from 'mysql2/promise';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DatabaseLoginInput } from '@shared/database.js';
import { openDatabases } from '@support/database-sandbox.js';
import { ADMIN_PASSWORD as MONGO_PASSWORD, hasMongo, startMongo, type MongoSandbox } from '@support/mongo-fixture.js';
import { hasMysql, startMysql, type MysqlSandbox } from '@support/mysql-fixture.js';
import {
  ADMIN_PASSWORD as POSTGRES_PASSWORD,
  hasPostgres,
  startPostgres,
  type PostgresSandbox,
} from '@support/postgres-fixture.js';
import { DB_PASSWORD, SETUP } from '@support/shop-database.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const MYSQL_PORT = 33_967;
const POSTGRES_PORT = 33_968;
const MONGO_PORT = 33_969;
const SILENT_PORT = 33_974;
const LOGIN: DatabaseLoginInput = {
  id: null,
  allowsChanges: false,
  engine: 'mysql',
  hostname: '127.0.0.1',
  port: MYSQL_PORT,
  username: 'app',
  password: DB_PASSWORD,
  database: '',
};
const POSTGRES: DatabaseLoginInput = {
  ...LOGIN,
  engine: 'postgresql',
  port: POSTGRES_PORT,
  password: POSTGRES_PASSWORD,
  database: 'postgres',
};

describe.skipIf(!hasMysql || !hasSshd)('queries that nobody waits for any more, in MySQL', () => {
  let mysql: MysqlSandbox;
  beforeAll(async () => {
    mysql = await startMysql(MYSQL_PORT);
    await mysql.admin.query(SETUP);
  }, 60_000);
  afterAll(() => mysql.stop());

  /** Never ends on its own, and never looks whether somebody still waits for it. */
  const ENDLESS =
    'SELECT COUNT(*) FROM orders a, orders b, orders c, orders d, orders e WHERE a.id + b.id + c.id + d.id + e.id > 5';
  async function countEndless(): Promise<number> {
    const [rows] = await mysql.admin.query<RowDataPacket[]>(
      "SELECT ID FROM information_schema.PROCESSLIST WHERE INFO LIKE '%+ e.id > 5' AND ID <> CONNECTION_ID()",
    );
    return rows.length;
  }

  it('ends a long export on the server when it is closed, and nothing else there', async () => {
    const { databases, sessionId, ref, connectAgain, csvPath } = await openDatabases(LOGIN);
    const bystander = databases.query({
      ...ref,
      sessionId: await connectAgain(),
      database: null,
      sql: 'SELECT SLEEP(3)',
    });
    const exporting = expect(databases.exportQuery({ ...ref, database: 'shop', sql: ENDLESS })).rejects.toMatchObject({
      code: 'DATABASE_CLOSED',
    });
    await expect.poll(countEndless).toBe(1);

    await databases.close(sessionId);

    await exporting;
    await expect.poll(countEndless, { timeout: 2000 }).toBe(0);
    // SLEEP answers with 1 when it was interrupted.
    expect((await bystander).rows).toEqual([['0']]);
    expect(await readdir(dirname(csvPath))).toEqual([]);
  });

  it('ends it with the next connection when this one was lost', async () => {
    const { databases, ref, connectAgain, loseConnection } = await openDatabases(LOGIN);
    const exporting = expect(databases.exportQuery({ ...ref, database: 'shop', sql: ENDLESS })).rejects.toThrow();
    await expect.poll(countEndless).toBe(1);

    loseConnection();
    await exporting;
    await delay(1000);
    expect(await countEndless()).toBe(1);
    await databases.stopUnfinished(await connectAgain());

    await expect.poll(countEndless, { timeout: 2000 }).toBe(0);
  });
});

describe.skipIf(!hasPostgres || !hasSshd)('queries that nobody waits for any more, in PostgreSQL', () => {
  let postgres: PostgresSandbox;
  let admin: pg.Client;
  beforeAll(async () => {
    postgres = await startPostgres(POSTGRES_PORT);
    admin = await postgres.connect('postgres');
  }, 60_000);
  afterAll(async () => {
    await admin.end();
    await postgres.stop();
  });

  it('ends a long export on the server when it is closed', async () => {
    const { databases, sessionId, ref } = await openDatabases(POSTGRES);
    // Small lists, because PostgreSQL would write one long list to the disk and need a while to remove it.
    const sql =
      'SELECT count(*) FROM generate_series(1, 90001) a, generate_series(1, 90001) b, generate_series(1, 90001) c';
    const exporting = expect(databases.exportQuery({ ...ref, database: 'postgres', sql })).rejects.toMatchObject({
      code: 'DATABASE_CLOSED',
    });
    const countRunning = async (): Promise<number> => {
      const found = await admin.query<{ query: string }>(
        `SELECT query FROM pg_stat_activity WHERE state = 'active' AND query LIKE '%90001%' AND pid <> pg_backend_pid()`,
      );
      return found.rows.length;
    };
    await expect.poll(countRunning, { timeout: 5000 }).toBe(1);

    await databases.close(sessionId);

    await exporting;
    // Sooner than the server would notice by itself.
    await expect.poll(countRunning, { timeout: 2500 }).toBe(0);
  });

  it('does not keep a tab open because of a server that says nothing', async () => {
    let isSilent = false;
    let openCount = 0;
    const server = createServer((socket) => {
      openCount += 1;
      socket.on('error', () => undefined).on('close', () => (openCount -= 1));
      if (isSilent) socket.resume();
      else socket.pipe(createConnection(POSTGRES_PORT, '127.0.0.1')).pipe(socket);
    });
    await new Promise<void>((resolve) => server.listen(SILENT_PORT, '127.0.0.1', resolve));
    const { databases, sessionId, ref } = await openDatabases({ ...POSTGRES, port: SILENT_PORT });
    await databases.close(sessionId);
    await expect.poll(() => openCount).toBe(0);
    isSilent = true;
    const waiting = expect(databases.overview(ref)).rejects.toMatchObject({ code: 'DATABASE_CLOSED' });
    await expect.poll(() => openCount).toBe(1);

    const startedAt = performance.now();
    await databases.close(sessionId);

    expect(performance.now() - startedAt).toBeLessThan(3000);
    await waiting;
    await expect.poll(() => openCount).toBe(0);
    server.close();
  }, 25_000);
});

describe.skipIf(!hasMongo || !hasSshd)('queries that nobody waits for any more, in MongoDB', () => {
  let mongo: MongoSandbox;
  beforeAll(async () => {
    mongo = await startMongo(MONGO_PORT);
    await mongo.admin
      .db('shop')
      .collection('orders')
      .insertMany(Array.from({ length: 250 }, (_unused, number) => ({ number })));
  }, 60_000);
  afterAll(() => mongo.stop());

  it('leaves nothing running on the server when it is closed', async () => {
    const sandbox = await openDatabases({ ...LOGIN, engine: 'mongodb', port: MONGO_PORT, password: MONGO_PASSWORD });
    const query = { type: 'find', filter: '{ $where: "sleep(200) || true" }', sort: '' } as const;
    const target = { ...sandbox.ref, database: 'shop', table: 'orders', query };
    const exporting = expect(sandbox.databases.exportDocuments(target)).rejects.toThrow();
    const countRunning = async (): Promise<number> => {
      const running = mongo.admin.db('admin').aggregate([{ $currentOp: {} }, { $match: { ns: 'shop.orders' } }]);
      return (await running.toArray()).length;
    };
    await expect.poll(countRunning, { timeout: 5000 }).toBeGreaterThan(0);

    await sandbox.databases.close(sandbox.sessionId);

    await exporting;
    await expect.poll(countRunning, { timeout: 10_000 }).toBe(0);
  });
});
