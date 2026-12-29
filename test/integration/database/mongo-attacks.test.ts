import { connect } from 'node:net';
import { randomUUID } from 'node:crypto';

import { BSON, Decimal128, Double, Int32, Long, ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DocumentWriter } from '@main/database/database-writer.js';
import { MongoReader } from '@main/database/mongo/mongo-reader.js';
import { ADMIN_PASSWORD, hasMongo, startMongo, type MongoSandbox } from '@support/mongo-fixture.js';
import { createWriter, storeOne } from '@support/mongo-writing.js';

const PORT = 34_103;
const ID = new ObjectId('65a1b2c3d4e5f60718293a4b');
const ID_TEXT = `{"$oid":"${ID.toHexString()}"}`;
const openStream = (): Promise<ReturnType<typeof connect>> => Promise.resolve(connect(PORT, '127.0.0.1'));

describe.skipIf(!hasMongo)('attacks on MongoDB', () => {
  let mongo: MongoSandbox;
  let writer: DocumentWriter;
  let reader: MongoReader;
  beforeAll(async () => {
    mongo = await startMongo(PORT);
    writer = createWriter(openStream);
    reader = new MongoReader({
      login: {
        id: randomUUID(),
        allowsChanges: true,
        engine: 'mongodb',
        hostname: '127.0.0.1',
        port: 1,
        username: 'app',
        password: ADMIN_PASSWORD,
        database: '',
      },
      openStream,
      onUnfinished: () => undefined,
    });
  }, 60_000);
  afterAll(async () => {
    await writer.dispose();
    await reader.dispose();
    await mongo.stop();
  });

  /** Every value with its exact type. */
  const exact = (bytes: Buffer): Record<string, unknown> =>
    BSON.EJSON.serialize(BSON.deserialize(bytes, { promoteValues: false, promoteLongs: false }), { relaxed: false });

  // 2^63 does not fit into a NumberLong. It is stored as -9223372036854775808, without a word.
  it('refuses a whole number that is too large, instead of storing another one', async () => {
    const { name, collection } = await storeOne(mongo, { _id: 'seed' });

    await writer
      .saveDocument(name, { documentId: null, version: null, text: '{ _id: 9, n: 9223372036854775808n }' })
      .catch(() => undefined);

    const [stored] = await collection.find({ n: { $exists: true } }, { promoteLongs: false }).toArray();
    expect(String(stored?.n ?? 'refused')).toBe('refused');
  });

  // The list of documents is read into objects of this language, which put fields that are called like
  // numbers first. So two documents get one and the same id, and that id is the exact one of the second.
  it('deletes nothing when the _id could also mean a twin', async () => {
    const name = { database: 'shop', table: `twins${Date.now()}` };
    const collection = mongo.admin.db(name.database).collection(name.table);
    const idOf = (...fields: [string, number][]): Map<string, unknown> =>
      new Map<string, unknown>([['_id', new Map(fields)]]);
    await collection.insertOne(idOf(['b', 1], ['1', 2]).set('who', 'first'));
    await collection.insertOne(idOf(['1', 2], ['b', 1]).set('who', 'second'));
    const { ids, documents } = await reader.documents({
      ...name,
      query: { type: 'find', filter: '', sort: '' },
      page: 0,
    });
    expect(documents[0]).toContain('first');
    const [chosen = ''] = ids;

    await expect(writer.readDocument(name, chosen)).rejects.toThrow(/does not name one document/);
    await expect(writer.deleteDocument(name, { documentId: chosen, version: '' })).rejects.toThrow(
      /does not name one document/,
    );

    expect(await collection.countDocuments()).toBe(2);
  });

  it('held: every number keeps its type through edits of values, lists and names', async () => {
    const start = new Map<string, unknown>([
      ['_id', ID],
      ['long', Long.fromNumber(5)],
      ['double', new Double(5)],
      ['int', new Int32(5)],
      ['dec', Decimal128.fromString('5.10')],
      ['longs', [Long.fromNumber(1), Long.fromNumber(2)]],
      ['mixed', [new Int32(1), new Double(2), Long.fromNumber(3)]],
      [
        'o',
        new Map<string, unknown>([
          ['2', new Double(1)],
          ['1', Long.fromNumber(1)],
          ['b', new Double(2)],
        ]),
      ],
    ]);
    const edit = async (change: (text: string) => string): Promise<Record<string, unknown>> => {
      const { name, bytes } = await storeOne(mongo, start);
      const { text, version } = await writer.readDocument(name, ID_TEXT);
      expect(change(text)).not.toBe(text);
      await writer.saveDocument(name, { documentId: ID_TEXT, version, text: change(text) });
      return exact(await bytes());
    };

    expect(await edit((text) => text.replace('long: 5', 'renamed: 5'))).toMatchObject({
      renamed: { $numberLong: '5' },
    });
    expect(await edit((text) => text.replace('double: 5', 'double: 7'))).toMatchObject({
      double: { $numberDouble: '7.0' },
    });
    expect(await edit((text) => text.replace('NumberDecimal("5.10")', '2.50'))).toMatchObject({
      dec: { $numberDecimal: '2.50' },
    });
    expect(await edit((text) => text.replace(/longs: \[\s*1,\s*2\s*\]/, 'longs: [1, 2, 3]'))).toMatchObject({
      longs: [{ $numberLong: '1' }, { $numberLong: '2' }, { $numberLong: '3' }],
    });
    expect(await edit((text) => text.replace(/mixed: \[\s*1,\s*2,\s*3\s*\]/, 'mixed: [2, 3]'))).toMatchObject({
      mixed: [{ $numberDouble: '2.0' }, { $numberLong: '3' }],
    });
    expect(await edit((text) => text.replace(/mixed: \[\s*1,\s*2,\s*3\s*\]/, 'mixed: [1, 9, 3]'))).toMatchObject({
      mixed: [{ $numberInt: '1' }, { $numberDouble: '9.0' }, { $numberLong: '3' }],
    });
    const inside = await edit((text) => text.replace(/"1": 1/, '"1": 4'));
    expect(inside).toMatchObject({
      o: { 1: { $numberLong: '4' }, 2: { $numberDouble: '1.0' }, b: { $numberDouble: '2.0' } },
    });
  });

  it('held: refuses what is no plain value', async () => {
    const { name, collection } = await storeOne(mongo, { _id: 'seed' });
    for (const text of [
      '{ _id: 1, e: ISODate("2024-02-30") }',
      '{ _id: 2, a: 1, a: 2 }',
      '{ _id: 6, ...{ a: 1 } }',
      '{ _id: 7, a: (function () { return 1 })() }',
      '{ _id: 8, a: `x` }',
      '{ _id: 9, a: 9007199254740993 }',
      '{ _id: 10, a: NumberLong("9223372036854775808") }',
      '{ _id: 11, a: NumberLong("12abc") }',
      '{ _id: 12, a: NumberInt(1.5) }',
      '{ _id: 13, a: process.exit() }',
      '{ _id: 14, a: HexData(300, "00") }',
      '{ _id: 15, a: Timestamp(1.5, 1) }',
      '{ _id: 16, a: /a/gy }',
    ]) {
      await expect(writer.saveDocument(name, { documentId: null, version: null, text }), text).rejects.toMatchObject({
        code: 'DATABASE_CHANGE_REFUSED',
      });
    }
    expect(await collection.countDocuments()).toBe(1);
  });
});
