import { readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { Binary, BSON, Decimal128, Long, ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DOCUMENTS_PER_PAGE, type DatabaseLoginInput, type DocumentPage } from '@shared/database.js';
import { openDatabases, type DatabaseSandbox } from '@support/database-sandbox.js';
import { ADMIN_PASSWORD, hasMongo, startMongo, type MongoSandbox } from '@support/mongo-fixture.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const PORT = 33_963;
const ORDERS = 250;
const LARGE = '9007199254740993';
/** An administrator, so only the app stands between a query and the data. */
const LOGIN: DatabaseLoginInput = {
  id: null,
  allowsChanges: false,
  engine: 'mongodb',
  hostname: '127.0.0.1',
  port: PORT,
  username: 'app',
  password: ADMIN_PASSWORD,
  database: '',
};

describe.skipIf(!hasMongo || !hasSshd)('Databases with MongoDB', () => {
  let mongo: MongoSandbox;
  beforeAll(async () => {
    mongo = await startMongo(PORT);
    const shop = mongo.admin.db('shop');
    const users = [new ObjectId(), new ObjectId()];
    await shop.collection('users').insertMany(users.map((_id, index) => ({ _id, name: `Țară ${index}` })));
    await shop.collection('order_items').insertOne({ sku: 'x' });
    await shop.collection('orders').insertMany(
      Array.from({ length: ORDERS }, (_unused, index) => ({
        number: index + 1,
        kind: index % 3,
        userId: users[index % 2],
        views: Long.fromString(LARGE),
        total: Decimal128.fromString('1.10'),
        raw: new Binary(Buffer.from([0, 255])),
        delivery: { city: 'Sibiu', driver: { userId: users[0] } },
        orderItemIds: [new ObjectId()],
        ...(index === 0 && { rare: true }),
      })),
    );
    await shop.collection('orders').createIndex({ number: 1 }, { unique: true });
    await mongo.admin
      .db('shop')
      .collection('ties')
      .insertMany(
        Array.from({ length: 1000 }, (_unused, index) => ({ index, kind: index % 3, filler: 'x'.repeat(300) })),
      );
    await shop.createCollection('ties_view', { viewOn: 'ties', pipeline: [] });
    await shop.createCollection('recent', { viewOn: 'orders', pipeline: [{ $match: { number: { $gt: 240 } } }] });
    await mongo.admin.db('archive').collection('old').insertOne({ a: 1 });
    await shop.command({ createUser: 'reader', pwd: 'reader', roles: ['read'] });
  }, 60_000);
  afterAll(() => mongo.stop());

  const find = (
    { databases, ref }: DatabaseSandbox,
    filter: string,
    { sort = '', page = 0, table = 'orders' } = {},
  ): Promise<DocumentPage> =>
    databases.documents({ ...ref, database: 'shop', table, query: { type: 'find', filter, sort }, page });
  const aggregate = ({ databases, ref }: DatabaseSandbox, pipeline: string): Promise<DocumentPage> =>
    databases.documents({
      ...ref,
      database: 'shop',
      table: 'orders',
      query: { type: 'aggregate', pipeline },
      page: 0,
    });

  it('lists databases and collections, without those of the server itself', async () => {
    const { databases, ref } = await openDatabases(LOGIN);

    const { version, databases: names } = await databases.overview(ref);

    expect(version).toMatch(/^\d+\.\d+/);
    expect(names).toEqual(['archive', 'shop']);
    expect(await databases.tables(ref, 'shop')).toEqual([
      { name: 'order_items', isView: false, rowCount: 1 },
      { name: 'orders', isView: false, rowCount: ORDERS },
      { name: 'recent', isView: true, rowCount: null },
      { name: 'ties', isView: false, rowCount: 1000 },
      { name: 'ties_view', isView: true, rowCount: null },
      { name: 'users', isView: false, rowCount: 2 },
    ]);
  });

  it('shows documents exactly as they are stored', async () => {
    const { documents } = await find(await openDatabases(LOGIN), '{ number: 7 }');

    expect(documents).toHaveLength(1);
    expect(documents[0]).toContain(`views: NumberLong("${LARGE}")`);
    expect(documents[0]).toContain('total: NumberDecimal("1.10")');
    expect(documents[0]).toContain('raw: HexData(0, "00ff")');
    expect(documents[0]).toContain('    city: "Sibiu"');
  });

  it('lays documents out as a table too, with a column for every field', async () => {
    const { grid } = await find(await openDatabases(LOGIN), '{ number: { $lt: 3 } }', { sort: '{ number: 1 }' });
    const cellsOf = (field: string): unknown[] => {
      const index = grid.columns.findIndex(({ name }) => name === field);
      return grid.rows.map((row) => row[index]);
    };

    expect(grid.columns.filter(({ isNumber }) => isNumber).map(({ name }) => name)).toEqual([
      'number',
      'kind',
      'views',
      'total',
    ]);
    expect(cellsOf('views')).toEqual([LARGE, LARGE]);
    expect(cellsOf('_id')[0]).toMatch(/^[0-9a-f]{24}$/);
    expect(cellsOf('rare')).toEqual(['true', '']);
    expect(cellsOf('delivery')[0]).toContain('city: "Sibiu"');
  });

  it('finds, sorts and pages', async () => {
    const sandbox = await openDatabases(LOGIN);

    const first = await find(sandbox, '{ kind: 1 }', { sort: '{ number: -1 }' });
    const last = await find(sandbox, '{ kind: 1 }', { sort: '{ number: -1 }', page: 4 });
    const view = await find(sandbox, '', { table: 'recent' });

    expect(first.documents).toHaveLength(DOCUMENTS_PER_PAGE);
    expect(first.documents[0]).toContain('number: 248');
    expect(first.isCut).toBe(true);
    expect(last.documents).toHaveLength(3);
    expect(last.isCut).toBe(false);
    expect(view.documents).toHaveLength(10);
  });

  it.each(['ties', 'ties_view'])(
    'shows every document of %s once when many are equal in the sorted field',
    async (table) => {
      const sandbox = await openDatabases(LOGIN);

      const pages = [];
      for (let page = 0; page < 1000 / DOCUMENTS_PER_PAGE; page += 1) {
        pages.push(await find(sandbox, '', { sort: '{ kind: 1 }', page, table }));
      }

      expect(new Set(pages.flatMap(({ documents }) => documents)).size).toBe(1000);
    },
  );

  it('runs a pipeline', async () => {
    const pipeline = '[{ $group: { _id: "$kind", count: { $sum: 1 } } }, { $sort: { _id: 1 } }]';

    const { documents } = await aggregate(await openDatabases(LOGIN), pipeline);

    expect(documents[0]).toBe('{\n  _id: 0,\n  count: 84\n}');
  });

  it('refuses to write, even as an administrator', async () => {
    const sandbox = await openDatabases(LOGIN);

    await expect(aggregate(sandbox, '[{ $out: "copy" }]')).rejects.toMatchObject({ code: 'DATABASE_READ_ONLY' });
    await expect(aggregate(sandbox, '[{ $merge: { into: "users" } }]')).rejects.toThrow();

    expect(await mongo.admin.db('shop').listCollections({ name: 'copy' }).toArray()).toEqual([]);
  });

  it('describes fields, indexes and likely relations', async () => {
    const { databases, ref } = await openDatabases(LOGIN);

    const { columns, indexes } = await databases.structure({ ...ref, database: 'shop', table: 'orders' });
    const view = await databases.structure({ ...ref, database: 'shop', table: 'recent' });
    const { tables, relations } = await databases.schema(ref, 'shop');

    expect(columns.rows).toContainEqual(['delivery.city', 'string', '100%']);
    expect(columns.rows).toContainEqual(['orderItemIds', 'objectId[]', '100%']);
    expect(indexes.rows).toEqual([
      ['_id_', '{ _id: 1 }', ''],
      ['number_1', '{ number: 1 }', 'unique'],
    ]);
    expect(view.indexes.rows).toEqual([]);
    expect(tables.map(({ name }) => name)).toEqual(['order_items', 'orders', 'ties', 'users']);
    expect(relations.map(({ columns: [field], targetTable }) => `${field ?? ''} > ${targetTable}`)).toEqual([
      'userId > users',
      'delivery.driver.userId > users',
      'orderItemIds > order_items',
    ]);
  });

  it('exports every document, without rounding any number', async () => {
    const { databases, ref, csvPath } = await openDatabases(LOGIN);
    const query = { type: 'find', filter: '', sort: '{ number: 1 }' } as const;

    expect(await databases.exportDocuments({ ...ref, database: 'shop', table: 'orders', query })).toBe(ORDERS);

    const lines = (await readFile(csvPath, 'utf8')).trimEnd().split('\n');
    const stored = await mongo.admin.db('shop').collection('orders').findOne({ number: 1 }, { promoteLongs: false });
    expect(lines).toHaveLength(ORDERS);
    const read: unknown = BSON.EJSON.parse(lines[0] ?? '', { relaxed: false });
    expect(BSON.EJSON.stringify(read, { relaxed: false })).toBe(BSON.EJSON.stringify(stored, { relaxed: false }));
  });

  it('keeps the file it was told to replace when the export fails', async () => {
    const { databases, ref, csvPath } = await openDatabases(LOGIN);
    await writeFile(csvPath, 'last week');
    const query = { type: 'aggregate', pipeline: '[{ $nope: 1 }]' } as const;

    await expect(databases.exportDocuments({ ...ref, database: 'shop', table: 'orders', query })).rejects.toThrow();

    expect(await readFile(csvPath, 'utf8')).toBe('last week');
    expect(await readdir(dirname(csvPath))).toEqual(['out.csv']);
  });

  it('explains what is wrong with a login or a query', async () => {
    const sandbox = await openDatabases(LOGIN);
    const { databases, sessionId } = sandbox;
    const save = (change: Partial<DatabaseLoginInput>): Promise<string> =>
      databases.saveLogin(sessionId, { ...LOGIN, ...change });

    await expect(save({ password: 'wrong' })).rejects.toMatchObject({ code: 'DATABASE_LOGIN_FAILED' });
    await expect(save({ username: '', password: '' })).rejects.toMatchObject({
      code: 'DATABASE_FAILED',
      message: 'Command listDatabases requires authentication',
    });
    const startedAt = performance.now();
    await expect(save({ port: 1 })).rejects.toMatchObject({ code: 'TUNNEL_FAILED' });
    expect(performance.now() - startedAt).toBeLessThan(5000);
    await expect(find(sandbox, '{ $nope: 1 }')).rejects.toThrow('unknown top level operator: $nope');
  });

  it('works with an account that may only read one database', async () => {
    const { databases, ref } = await openDatabases({
      ...LOGIN,
      username: 'reader',
      password: 'reader',
      database: 'shop',
    });

    expect((await databases.overview(ref)).databases).toEqual(['shop']);
    expect(await databases.tables(ref, 'shop')).toHaveLength(6);
    const query = { type: 'find', filter: '', sort: '' } as const;
    await expect(
      databases.documents({ ...ref, database: 'archive', table: 'old', query, page: 0 }),
    ).rejects.toMatchObject({ message: 'not authorized on archive' });
  });

  it('stops waiting when it is closed, and leaves nothing behind', async () => {
    const countSockets = async (): Promise<number> =>
      (await readdir(tmpdir())).filter((name) => name.startsWith('ssh-manager-')).length;
    const before = await countSockets();
    const sandbox = await openDatabases(LOGIN);
    const slow = find(sandbox, '{ $where: "sleep(1000) || true" }');
    const failure = expect(slow).rejects.toMatchObject({ code: 'DATABASE_CLOSED' });
    await delay(300);

    await sandbox.databases.close(sandbox.sessionId);

    await failure;
    await expect.poll(countSockets).toBe(before);
    expect((await find(sandbox, '{ number: 1 }')).documents).toHaveLength(1);
  });
});
