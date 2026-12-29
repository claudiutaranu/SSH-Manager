import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { RowDataPacket } from 'mysql2/promise';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ROWS_PER_PAGE, type DatabaseLoginInput } from '@shared/database.js';
import { openDatabases, type DatabaseSandbox } from '@support/database-sandbox.js';
import { hasMysql, startMysql, type MysqlSandbox } from '@support/mysql-fixture.js';
import { DB_PASSWORD, ORDERS, SETUP } from '@support/shop-database.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const PORT = 33_961;
/** Everything is allowed for this user, so only the app stands between a query and the data. */
const LOGIN: DatabaseLoginInput = {
  id: null,
  allowsChanges: false,
  engine: 'mysql',
  hostname: '127.0.0.1',
  port: PORT,
  username: 'app',
  password: DB_PASSWORD,
  database: '',
};

describe.skipIf(!hasMysql || !hasSshd)('Databases', () => {
  let mysql: MysqlSandbox;
  beforeAll(async () => {
    mysql = await startMysql(PORT);
    await mysql.admin.query(SETUP);
  }, 60_000);
  afterAll(() => mysql.stop());

  const setUp = (login: DatabaseLoginInput | null = LOGIN): Promise<DatabaseSandbox> => openDatabases(login);

  async function countOrders(): Promise<unknown> {
    const [rows] = await mysql.admin.query('SELECT COUNT(*) AS count FROM shop.orders');
    return rows;
  }

  it('lists databases and tables, without those of the server itself', async () => {
    const { databases, ref } = await setUp();

    const { version, databases: names } = await databases.overview(ref);
    const tables = await databases.tables(ref, 'shop');

    expect(version).toMatch(/^\d+\.\d+/);
    expect(names).toEqual(['map', 'odd.na`me', 'shop']);
    expect(tables.map(({ name, isView }) => [name, isView])).toEqual([
      ['big', true],
      ['ids', false],
      ['keyless', false],
      ['orders', false],
      ['ties', false],
    ]);
    expect(await databases.tables(ref, 'odd.na`me')).toEqual([]);
  });

  it('shows values exactly as they are stored', async () => {
    const { databases, ref } = await setUp();

    const { rows, columns } = await databases.query({
      ...ref,
      database: 'shop',
      sql: 'SELECT id, name, total, made, raw, note FROM orders WHERE id = 7',
    });
    const large = await databases.query({ ...ref, database: 'shop', sql: 'SELECT id FROM ids' });

    expect(rows).toEqual([['7', 'Țară 7', '7.50', '2026-12-26 10:00:00', '0x00ff', null]]);
    expect(columns.map(({ isNumber }) => isNumber)).toEqual([true, false, true, false, false, false]);
    expect(large.rows).toEqual([['18446744073709551615']]);
  });

  it('reads a table page by page, in the chosen order', async () => {
    const { databases, ref } = await setUp();
    const table = { ...ref, database: 'shop', table: 'orders' };

    const first = await databases.rows({ ...table, page: 0, sort: { column: 'id', isDescending: true } });
    const last = await databases.rows({ ...table, page: 2, sort: { column: 'id', isDescending: true } });

    expect(first.rows).toHaveLength(ROWS_PER_PAGE);
    expect(first.rows[0]?.[0]).toBe('250');
    expect(first.isCut).toBe(true);
    expect(last.rows).toHaveLength(50);
    expect(last.isCut).toBe(false);
  });

  it('describes the columns and indexes of a table', async () => {
    const { databases, ref } = await setUp();

    const { columns, indexes } = await databases.structure({ ...ref, database: 'shop', table: 'orders' });

    expect(columns.rows.map(([name]) => name)).toEqual(['id', 'name', 'total', 'made', 'raw', 'note']);
    expect(indexes.rows).toHaveLength(1);
  });

  it('reads how tables point to each other', async () => {
    const { databases, ref } = await setUp();

    const { tables, relations } = await databases.schema(ref, 'map');

    expect(tables.map(({ name }) => name)).toEqual(['cities', 'counties', 'mayors']);
    expect(tables[0]?.columns[0]).toEqual({ name: 'id', type: 'int', isPrimary: true });
    const cities = { table: 'cities', columns: ['county_id'], targetTable: 'counties', targetColumns: ['id'] };
    const mayors = { table: 'mayors', columns: ['city_id'], targetTable: 'cities', targetColumns: ['id'] };
    expect(relations).toEqual([
      { ...cities, isOneToOne: false, isGuessed: false },
      { ...mayors, isOneToOne: true, isGuessed: false },
    ]);
  });

  it('cuts long results, with or without a LIMIT, and still works afterwards', async () => {
    const { databases, ref } = await setUp();
    const sql = 'SELECT a.id FROM orders a, orders b';

    for (const query of [sql, `${sql} LIMIT 60000`]) {
      const result = await databases.query({ ...ref, database: 'shop', sql: query });
      expect(result.rows).toHaveLength(500);
      expect(result.isCut).toBe(true);
    }
  });

  it.each([
    'DROP TABLE shop.orders',
    'TRUNCATE shop.orders',
    'DELETE FROM shop.orders',
    'CALL shop.wipe()',
    'SELECT 1; DELETE FROM shop.orders',
    'WITH x AS (SELECT 1) DELETE FROM shop.orders',
    'SELECT * FROM shop.orders FOR UPDATE',
    'CREATE USER intruder',
  ])('changes nothing, even as an administrator: %s', async (sql) => {
    const { databases, ref } = await setUp();
    const before = await countOrders();

    await expect(databases.query({ ...ref, database: 'shop', sql })).rejects.toThrow();

    expect(await countOrders()).toEqual(before);
    expect((await databases.query({ ...ref, database: null, sql: 'SELECT 1' })).rows).toEqual([['1']]);
  });

  it('passes on what the server says about a mistake', async () => {
    const { databases, ref } = await setUp();

    const query = databases.query({ ...ref, database: 'shop', sql: 'SELECT nothing FROM orders' });

    await expect(query).rejects.toMatchObject({
      code: 'DATABASE_FAILED',
      message: "Unknown column 'nothing' in 'field list'",
    });
  });

  it('exports every row', async () => {
    const { databases, ref, csvPath } = await setUp();

    expect(await databases.exportTable({ ...ref, database: 'shop', table: 'orders' })).toBe(ORDERS);
    const lines = (await readFile(csvPath, 'utf8')).trimEnd().split('\r\n');
    expect(lines).toHaveLength(ORDERS + 1);
    expect(lines[0]).toBe('\uFEFFid,name,total,made,raw,note');
    expect(lines[1]).toBe('1,Țară 1,1.50,2026-12-26 10:00:00,0x00ff,');
  });

  it('keeps the file it was told to replace when the export fails', async () => {
    const { databases, ref, csvPath } = await setUp();
    await writeFile(csvPath, 'last week');

    await expect(databases.exportQuery({ ...ref, database: 'shop', sql: 'SELECT nope' })).rejects.toThrow();

    expect(await readFile(csvPath, 'utf8')).toBe('last week');
    expect(await readdir(dirname(csvPath))).toEqual(['out.csv']);
  });

  it.each(['ties', 'keyless'])('shows every row of %s once when many are equal in the sorted column', async (name) => {
    const { databases, ref } = await setUp();
    const table = { ...ref, database: 'shop', table: name, sort: { column: 'kind', isDescending: false } };

    const pages = [];
    for (let page = 0; page < 5; page += 1) pages.push(await databases.rows({ ...table, page }));

    expect(new Set(pages.flatMap(({ rows }) => rows.map(([id]) => id))).size).toBe(500);
  });

  it('can show tables while an export is running', async () => {
    const { databases, ref } = await setUp();
    const sql = 'SELECT a.id, SLEEP(0.01) FROM orders a';
    const exporting = databases.exportQuery({ ...ref, database: 'shop', sql });
    await delay(300);
    const startedAt = performance.now();

    await databases.query({ ...ref, database: null, sql: 'SELECT 1' });

    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(await exporting).toBe(ORDERS);
  }, 10_000);

  it('drops queries that wait when the login is forgotten', async () => {
    const { databases, ref } = await setUp();
    const running = databases.query({ ...ref, database: null, sql: 'SELECT SLEEP(3)' });
    const waiting = databases.query({ ...ref, database: null, sql: 'SELECT 1' });
    const failures = Promise.all([
      expect(running).rejects.toMatchObject({ code: 'DATABASE_CLOSED' }),
      expect(waiting).rejects.toMatchObject({ code: 'DATABASE_CLOSED' }),
    ]);
    await delay(300);

    await databases.forgetLogin(ref);

    await failures;
  });

  it('asks for the password again when the address changes, so it cannot be sent elsewhere', async () => {
    const { databases, sessionId, ref } = await setUp();

    const moved = databases.saveLogin(sessionId, { ...LOGIN, id: ref.loginId, hostname: 'localhost', password: '' });

    await expect(moved).rejects.toMatchObject({ code: 'PASSWORD_REQUIRED' });
  });

  it('saves a login only when it works, and never shows its password', async () => {
    const { databases, sessionId, readVault } = await setUp(null);

    const wrong = databases.saveLogin(sessionId, { ...LOGIN, password: 'wrong' });
    await expect(wrong).rejects.toMatchObject({ code: 'DATABASE_LOGIN_FAILED' });
    expect(databases.logins(sessionId)).toEqual([]);
    const closed = databases.saveLogin(sessionId, { ...LOGIN, port: 1 });
    await expect(closed).rejects.toMatchObject({ code: 'TUNNEL_FAILED' });

    const id = await databases.saveLogin(sessionId, LOGIN);
    expect(databases.logins(sessionId)).toEqual([
      {
        id,
        engine: 'mysql',
        hostname: '127.0.0.1',
        port: PORT,
        username: 'app',
        database: '',
        allowsChanges: false,
      },
    ]);
    expect(readVault()).toContain(DB_PASSWORD);
    expect(await databases.saveLogin(sessionId, { ...LOGIN, id, password: '' })).toBe(id);
    expect(readVault()).toContain(DB_PASSWORD);

    await databases.forgetLogin({ sessionId, loginId: id });
    expect(readVault()).not.toContain(DB_PASSWORD);
  });

  it('fails instead of waiting when the server closes the connection during a query', async () => {
    const { databases, ref } = await setUp();
    const query = databases.query({ ...ref, database: null, sql: 'SELECT SLEEP(20), CONNECTION_ID()' });
    const failure = expect(query).rejects.toMatchObject({ code: 'DATABASE_CLOSED' });
    await expect
      .poll(async () => {
        const [rows] = await mysql.admin.query<RowDataPacket[]>(
          "SELECT ID FROM information_schema.PROCESSLIST WHERE INFO LIKE '%SELECT SLEEP(20)%' AND ID <> CONNECTION_ID()",
        );
        const id: unknown = rows[0]?.ID;
        if (typeof id === 'number') await mysql.admin.query(`KILL ${id}`);
        return typeof id;
      })
      .toBe('number');

    await failure;
  });

  it('comes back after the server closed the connection', async () => {
    const { databases, ref } = await setUp();
    const result = await databases.query({ ...ref, database: null, sql: 'SELECT CONNECTION_ID()' });
    await mysql.admin.query(`KILL ${result.rows[0]?.[0] ?? ''}`);

    await databases.query({ ...ref, database: null, sql: 'SELECT 1' }).catch(() => undefined);

    expect((await databases.query({ ...ref, database: null, sql: 'SELECT 1' })).rows).toEqual([['1']]);
  });
});
