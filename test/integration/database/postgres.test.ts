import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:net';

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ROWS_PER_PAGE, type DatabaseLoginInput } from '@shared/database.js';
import { toSqlName } from '@shared/sql-names.js';
import { openDatabases } from '@support/database-sandbox.js';
import { ADMIN_PASSWORD, hasPostgres, startPostgres, type PostgresSandbox } from '@support/postgres-fixture.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const PORT = 33_962;
const SILENT_PORT = 33_964;
const ORDERS = 1250;
const MEBIBYTE = 1024 * 1024;
/** An administrator, so only the app stands between a query and the data. */
const LOGIN: DatabaseLoginInput = {
  id: null,
  allowsChanges: false,
  engine: 'postgresql',
  hostname: '127.0.0.1',
  port: PORT,
  username: 'app',
  password: ADMIN_PASSWORD,
  database: 'shop',
};
const SETUP = `
  CREATE TABLE counties (id int PRIMARY KEY, name text);
  CREATE TABLE cities (id int PRIMARY KEY, county_id int NOT NULL REFERENCES counties);
  CREATE TABLE mayors (id int PRIMARY KEY, city_id int UNIQUE REFERENCES cities);
  CREATE TABLE orders (id bigint PRIMARY KEY, name text, total numeric(30, 2), made timestamptz, raw bytea,
    note text, tags int[], extra jsonb, kind int);
  INSERT INTO orders SELECT i, 'Țară ' || i, i + 0.5, '2026-12-26 10:00:00+00', '\\x00ff', NULL, '{1,2}', '{"a": 1}', i % 3
    FROM generate_series(1, ${ORDERS}) i;
  CREATE TABLE keyless AS SELECT i AS page_row, i % 3 AS kind, '{}'::json AS extra FROM generate_series(1, 1000) i ORDER BY random();
  CREATE VIEW big AS SELECT * FROM orders WHERE total > 100;
  CREATE TABLE "Camel Case" (id int);
  CREATE TABLE "dot.ted" (id int); INSERT INTO "dot.ted" VALUES (1);
  CREATE SCHEMA dot; CREATE TABLE dot.ted (id int PRIMARY KEY); INSERT INTO dot.ted VALUES (2);
  CREATE SCHEMA "we'ird""x"; CREATE TABLE "we'ird""x"."t'a""b" (id int); INSERT INTO "we'ird""x"."t'a""b" VALUES (3);
  CREATE TABLE logs (id int, day date, city_id int REFERENCES cities, PRIMARY KEY (day, id)) PARTITION BY RANGE (day);
  CREATE TABLE logs_2026 PARTITION OF logs FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
  CREATE FUNCTION wipe() RETURNS int LANGUAGE sql AS 'DELETE FROM orders; SELECT 1';
  ANALYZE orders;
`;

describe.skipIf(!hasPostgres || !hasSshd)('Databases with PostgreSQL', () => {
  let postgres: PostgresSandbox;
  let admin: pg.Client;
  beforeAll(async () => {
    postgres = await startPostgres(PORT);
    const first = await postgres.connect('postgres');
    await first.query('CREATE DATABASE shop');
    await first.query('CREATE DATABASE archive');
    await first.end();
    admin = await postgres.connect('shop');
    await admin.query(SETUP);
  }, 60_000);
  afterAll(async () => {
    await admin.end();
    await postgres.stop();
  });

  it('lists databases, and tables with their schema', async () => {
    const { databases, ref } = await openDatabases(LOGIN);

    const { version, databases: names } = await databases.overview(ref);
    const tables = await databases.tables(ref, 'shop');

    expect(version).toMatch(/^\d+/);
    expect(names).toEqual(['shop', 'archive', 'postgres']);
    expect(tables.map(({ name }) => name)).toEqual([
      'Camel Case',
      'big',
      'cities',
      'counties',
      '"public"."dot.ted"',
      'keyless',
      'logs',
      'logs_2026',
      'mayors',
      'orders',
      'dot.ted',
      `"we'ird""x"."t'a""b"`,
    ]);
    expect(tables.find(({ name }) => name === 'orders')).toMatchObject({ isView: false, rowCount: ORDERS });
    expect(tables.find(({ name }) => name === 'big')).toMatchObject({ isView: true, rowCount: null });
    expect(await databases.tables(ref, 'archive')).toEqual([]);
  });

  it('opens every listed table, whatever its name', async () => {
    const { databases, ref } = await openDatabases(LOGIN);
    const read = async (table: string): Promise<unknown> =>
      (await databases.rows({ ...ref, database: 'shop', table, page: 0, sort: null })).rows;

    for (const { name } of await databases.tables(ref, 'shop')) await read(name);
    expect(await read('"public"."dot.ted"')).toEqual([['1']]);
    expect(await read('dot.ted')).toEqual([['2']]);
    expect(await read(`"we'ird""x"."t'a""b"`)).toEqual([['3']]);
  });

  it('shows values exactly as the server writes them', async () => {
    const { databases, ref } = await openDatabases(LOGIN);
    const sql = 'SELECT id, name, total, raw, note, tags, extra FROM orders WHERE id = 7';

    const { rows, columns } = await databases.query({ ...ref, database: 'shop', sql });
    const large = await databases.query({ ...ref, database: 'shop', sql: 'SELECT 9223372036854775807' });
    const none = await databases.query({ ...ref, database: 'shop', sql: 'SELECT id FROM orders WHERE id < 0' });

    expect(rows).toEqual([['7', 'Țară 7', '7.50', '0x00ff', null, '{1,2}', '{"a": 1}']]);
    expect(columns.map(({ isNumber }) => isNumber)).toEqual([true, false, true, false, false, false, false]);
    expect(large.rows).toEqual([['9223372036854775807']]);
    expect(none).toMatchObject({ columns: [{ name: 'id' }], rows: [] });
  });

  it('shows every row once, page by page, even with equal values', async () => {
    const { databases, ref } = await openDatabases(LOGIN);
    const table = { ...ref, database: 'shop', table: 'orders', sort: { column: 'kind', isDescending: true } };

    const pages = [];
    for (let page = 0; page < ORDERS / ROWS_PER_PAGE; page += 1) pages.push(await databases.rows({ ...table, page }));

    expect(new Set(pages.flatMap(({ rows }) => rows.map(([id]) => id))).size).toBe(ORDERS);
    expect(pages.map(({ isCut }) => isCut).lastIndexOf(true)).toBe(pages.length - 2);
  });

  it('does so without a primary key too', async () => {
    const { databases, ref } = await openDatabases(LOGIN);
    const table = { ...ref, database: 'shop', table: 'keyless', sort: { column: 'kind', isDescending: false } };

    const pages = [];
    for (let page = 0; page < 10; page += 1) pages.push(await databases.rows({ ...table, page }));

    expect(new Set(pages.flatMap(({ rows }) => rows.map(([number]) => number))).size).toBe(1000);
  });

  it('describes a table and the relations between tables', async () => {
    const { databases, ref } = await openDatabases(LOGIN);

    const { columns, indexes } = await databases.structure({ ...ref, database: 'shop', table: 'orders' });
    const { tables, relations } = await databases.schema(ref, 'shop');

    expect(columns.rows[2]?.slice(0, 3)).toEqual(['total', 'numeric(30,2)', 'YES']);
    expect(indexes.rows).toHaveLength(1);
    expect(tables.map(({ name }) => name)).not.toContain('logs_2026');
    expect(tables.find(({ name }) => name === 'logs')?.columns.filter(({ isPrimary }) => isPrimary)).toHaveLength(2);
    expect(
      relations.map(({ table, targetTable, isOneToOne, isGuessed }) => [table, targetTable, isOneToOne, isGuessed]),
    ).toEqual([
      ['cities', 'counties', false, false],
      ['logs', 'cities', false, false],
      ['mayors', 'cities', true, false],
    ]);
  });

  it.each([
    'DROP TABLE orders',
    'SELECT 1; DELETE FROM orders',
    'SELECT 1; COMMIT; DELETE FROM orders',
    'WITH gone AS (DELETE FROM orders RETURNING id) SELECT * FROM gone',
    'EXPLAIN ANALYZE DELETE FROM orders',
    'SELECT wipe()',
    'SELECT * INTO copy FROM orders',
    "SELECT set_config('transaction_read_only', 'off', false), wipe()",
    "COPY orders TO PROGRAM 'cat'",
  ])('changes nothing, even as an administrator: %s', async (sql) => {
    const { databases, ref } = await openDatabases(LOGIN);

    await expect(databases.query({ ...ref, database: 'shop', sql })).rejects.toThrow();

    const { rows } = await admin.query("SELECT count(*)::int AS count, to_regclass('copy') AS copy FROM orders");
    expect(rows).toEqual([{ count: ORDERS, copy: null }]);
    expect((await databases.query({ ...ref, database: 'shop', sql: 'SELECT 1' })).rows).toEqual([['1']]);
  });

  it('cuts long results and keeps the same connection', async () => {
    const { databases, ref } = await openDatabases(LOGIN);
    const connectionId = async (): Promise<unknown> =>
      (await databases.query({ ...ref, database: 'shop', sql: 'SELECT pg_backend_pid()' })).rows;
    const before = await connectionId();

    const result = await databases.query({ ...ref, database: 'shop', sql: 'SELECT a.id FROM orders a, orders b' });

    expect(result.rows).toHaveLength(500);
    expect(result.isCut).toBe(true);
    expect(await connectionId()).toEqual(before);
  });

  it('exports every row', async () => {
    const { databases, ref, csvPath } = await openDatabases(LOGIN);

    expect(await databases.exportTable({ ...ref, database: 'shop', table: 'orders' })).toBe(ORDERS);

    expect((await readFile(csvPath, 'utf8')).trimEnd().split('\r\n')).toHaveLength(ORDERS + 1);
  });

  it('explains what is wrong with a login or a query', async () => {
    const { databases, sessionId, ref } = await openDatabases(LOGIN);
    const save = (change: Partial<DatabaseLoginInput>): Promise<string> =>
      databases.saveLogin(sessionId, { ...LOGIN, ...change });

    // Several times, because the server says why and hangs up at almost the same moment.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await expect(save({ password: 'wrong' })).rejects.toMatchObject({ code: 'DATABASE_LOGIN_FAILED' });
    }
    await expect(save({ database: 'nope' })).rejects.toMatchObject({ message: 'database "nope" does not exist' });
    await expect(save({ id: ref.loginId, engine: 'mysql', password: '' })).rejects.toMatchObject({
      code: 'PASSWORD_REQUIRED',
    });
    await expect(
      databases.query({ ...ref, database: 'shop', sql: 'SELECT nothing FROM orders' }),
    ).rejects.toMatchObject({ code: 'DATABASE_FAILED', message: 'column "nothing" does not exist' });
  });

  it('closes the connection to a server that says nothing', async () => {
    const { databases, sessionId } = await openDatabases(null);
    let openCount = 0;
    const silent = createServer((socket) => {
      openCount += 1;
      socket.resume().on('close', () => (openCount -= 1));
    });
    await new Promise<void>((resolve) => silent.listen(SILENT_PORT, '127.0.0.1', resolve));

    await expect(databases.saveLogin(sessionId, { ...LOGIN, port: SILENT_PORT })).rejects.toMatchObject({
      code: 'TUNNEL_FAILED',
    });

    await expect.poll(() => openCount).toBe(0);
    silent.close();
  }, 25_000);

  it('never uses a password that is saved elsewhere on this computer', async () => {
    const { databases, sessionId } = await openDatabases(null);
    process.env.PGPASSWORD = ADMIN_PASSWORD;

    const saving = databases.saveLogin(sessionId, { ...LOGIN, password: '' });

    await expect(saving).rejects.toMatchObject({ code: 'DATABASE_LOGIN_FAILED' });
    delete process.env.PGPASSWORD;
  });

  it('comes back after the server closed the connection, also during a query', async () => {
    const { databases, ref } = await openDatabases(LOGIN);
    const query = databases.query({ ...ref, database: 'shop', sql: 'SELECT pg_sleep(20)' });
    const failure = expect(query).rejects.toMatchObject({ code: 'DATABASE_CLOSED' });
    const stop = "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query = 'SELECT pg_sleep(20)'";
    await expect.poll(async () => (await admin.query(stop)).rowCount).toBe(1);

    await failure;

    expect((await databases.query({ ...ref, database: 'shop', sql: 'SELECT 1' })).rows).toEqual([['1']]);
  });

  it('shows and exports rows that hold whole files without running out of memory', async () => {
    await admin.query(
      `CREATE TABLE files AS SELECT i AS id, decode(repeat('ab', 3000000), 'hex') AS content, repeat('x', 3000000) AS text FROM generate_series(1, 60) i`,
    );
    const { databases, ref, csvPath } = await openDatabases(LOGIN);
    const before = process.memoryUsage().rss;

    const page = await databases.rows({ ...ref, database: 'shop', table: 'files', page: 0, sort: null });
    const rowCount = await databases.exportTable({ ...ref, database: 'shop', table: 'files' });

    expect(page.rows).toHaveLength(60);
    expect(rowCount).toBe(60);
    expect((await stat(csvPath)).size).toBeGreaterThan(60 * 9_000_000);
    expect(process.memoryUsage().rss - before).toBeLessThan(700 * MEBIBYTE);
    await admin.query('DROP TABLE files');
  });
});

describe('toSqlName', () => {
  it('writes every name so that no letter in it can end it early', () => {
    expect(toSqlName('mysql', { database: 'a`b', table: 'c' })).toBe('`a``b`.`c`');
    expect(toSqlName('postgresql', { database: 'x', table: 'Users' })).toBe('"public"."Users"');
    expect(toSqlName('postgresql', { database: 'x', table: 'sales.orders' })).toBe('"sales"."orders"');
    expect(toSqlName('postgresql', { database: 'x', table: '"a.b"."c""d"' })).toBe('"a.b"."c""d"');
    expect(toSqlName('postgresql', { database: 'x', table: '"a"."b"; DROP' })).toBe('"""a"""."""b""; DROP"');
  });
});
