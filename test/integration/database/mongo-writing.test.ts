import { connect } from 'node:net';

import {
  Binary,
  BSONRegExp,
  BSONSymbol,
  Code,
  DBRef,
  Decimal128,
  Double,
  Int32,
  Long,
  MaxKey,
  MinKey,
  ObjectId,
  Timestamp,
  UUID,
  type Document,
} from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DocumentWriter } from '@main/database/database-writer.js';
import { readStoredDocument } from '@main/database/mongo/bson-tree.js';
import { planDelete, planUpdate } from '@main/database/mongo/document-change.js';
import { hasMongo, startMongo, type MongoSandbox } from '@support/mongo-fixture.js';
import { bytesOf, createWriter, storeOne } from '@support/mongo-writing.js';

const PORT = 33_990;
const ID = new ObjectId('65a1b2c3d4e5f60718293a4b');
const ID_TEXT = `{"$oid":"${ID.toHexString()}"}`;
const EXACT = { locale: 'simple' };

describe.skipIf(!hasMongo)('Changing documents of MongoDB', () => {
  let mongo: MongoSandbox;
  let writer: DocumentWriter;
  beforeAll(async () => {
    mongo = await startMongo(PORT);
    writer = createWriter(() => Promise.resolve(connect(PORT, '127.0.0.1')));
  }, 60_000);
  afterAll(async () => {
    await writer.dispose();
    await mongo.stop();
  });

  /** Everything whose type or value could get lost, in an order that objects would not keep. */
  const everything = (counter: unknown): Map<string, unknown> =>
    new Map<string, unknown>([
      ['_id', ID],
      ['counter', counter],
      ['whole', new Double(1)],
      ['zero', new Double(-0)],
      ['nan', new Double(NaN)],
      ['infinite', new Double(-Infinity)],
      ['huge', new Double(1e20)],
      ['int', new Int32(1)],
      ['long', Long.fromNumber(1)],
      ['large', Long.fromString('9007199254740993')],
      ['decimal', Decimal128.fromString('1.10')],
      ['text', 'a "ș"\n\u2028 \u0000'],
      ['yes', true],
      ['nothing', null],
      ['date', new Date('2026-01-02T03:04:05.006Z')],
      ['old date', new Date(-1)],
      ['bytes', new Binary(Buffer.alloc(500, 7))],
      ['old bytes', new Binary(Buffer.from('ab'), 2)],
      ['uuid', new UUID('0189d4c2-7c1e-7a4b-9f43-0123456789ab')],
      ['pattern', new BSONRegExp('(?i)a/b', 'x')],
      ['code', new Code('return 1')],
      ['scoped', new Code('return x', { x: new Double(1) })],
      ['symbol', new BSONSymbol('s')],
      ['time', new Timestamp({ t: 5, i: 2 })],
      ['low', new MinKey()],
      ['high', new MaxKey()],
      ['reference', new DBRef('users', ID, 'other')],
      ['dotted.name', new Double(2)],
      ['__proto__', 'x'],
      ['2', 'b'],
      [
        '1',
        new Map<string, unknown>([
          ['b.c', new Double(1)],
          ['10', new Int32(1)],
          ['9', Long.fromNumber(1)],
        ]),
      ],
      [
        'list',
        [
          new Int32(1),
          new Double(2),
          Long.fromNumber(3),
          new Map([
            ['7', new Double(1)],
            ['3', new Double(1)],
          ]),
        ],
      ],
    ]);

  it('changes one field, and not one byte of all the others', async () => {
    const { name, bytes } = await storeOne(mongo, everything(new Int32(5)));
    expect((await bytes()).equals(bytesOf(everything(new Int32(5))))).toBe(true);
    const { text, version } = await writer.readDocument(name, ID_TEXT);

    const edited = text.replace('counter: 5', 'counter: 6');
    const id = await writer.saveDocument(name, { documentId: ID_TEXT, version, text: edited });

    expect(id).toBe(ID_TEXT);
    expect((await bytes()).equals(bytesOf(everything(new Int32(6))))).toBe(true);
  });

  it('writes nothing when nothing was changed', async () => {
    const { name, bytes } = await storeOne(mongo, everything(new Int32(5)));
    const before = await bytes();
    const { text, version } = await writer.readDocument(name, ID_TEXT);

    await writer.saveDocument(name, { documentId: ID_TEXT, version, text });

    expect((await bytes()).equals(before)).toBe(true);
    expect((await writer.readDocument(name, ID_TEXT)).version).toBe(version);
  });

  it('changes a value deep inside, and keeps the types and the order around it', async () => {
    const inner = (city: string): Map<string, unknown> =>
      new Map<string, unknown>([
        ['9', new Double(1)],
        ['city', city],
        ['1', [new Int32(1), new Double(1), Long.fromNumber(1)]],
        ['a.b', new Double(3)],
        ['ref', new DBRef('users', ID)],
      ]);
    const build = (city: string): Map<string, unknown> =>
      new Map<string, unknown>([
        ['_id', ID],
        ['in', inner(city)],
      ]);
    const { name, bytes } = await storeOne(mongo, build('Sibiu'));
    const { text, version } = await writer.readDocument(name, ID_TEXT);

    await writer.saveDocument(name, { documentId: ID_TEXT, version, text: text.replace('Sibiu', 'Cluj') });

    expect((await bytes()).equals(bytesOf(build('Cluj')))).toBe(true);
  });

  it('leaves a date alone that this language does not know', async () => {
    const { name, collection, bytes } = await storeOne(mongo, { _id: ID, a: 1, far: new Date(8.64e15) });
    await collection.updateOne({}, [{ $set: { far: { $add: ['$far', Long.fromNumber(5)] } } }]);
    const before = readStoredDocument(await bytes()).fields[2]?.value.bytes;
    const { text, version } = await writer.readDocument(name, ID_TEXT);
    expect(text).toContain('out of range: 8640000000000005 ms');

    await writer.saveDocument(name, { documentId: ID_TEXT, version, text: text.replace('a: 1', 'a: 2') });

    const after = readStoredDocument(await bytes()).fields;
    expect(after[1]?.value.bytes.readInt32LE()).toBe(2);
    expect(before && after[2]?.value.bytes.equals(before)).toBe(true);
  });

  it('adds and removes fields', async () => {
    const { name, collection } = await storeOne(mongo, { _id: ID, a: 1, b: 2 });
    const { version } = await writer.readDocument(name, ID_TEXT);
    const text = `{ _id: ObjectId("${ID.toHexString()}"), a: 1, c: null }`;

    await writer.saveDocument(name, { documentId: ID_TEXT, version, text });

    expect(await collection.findOne()).toEqual({ _id: ID, a: 1, c: null });
  });

  it.each<[string, Document]>([
    ['the same field', { $set: { a: 5 } }],
    ['another field', { $set: { b: 5 } }],
    ['only the type of a number', { $set: { b: new Double(2) } }],
    ['a new field', { $set: { c: 1 } }],
  ])('notices that someone else changed %s', async (_case, change) => {
    const { name, collection, bytes } = await storeOne(mongo, { _id: ID, a: 1, b: 2 });
    const { text, version } = await writer.readDocument(name, ID_TEXT);
    await collection.updateOne({}, change);
    const before = await bytes();

    const edited = { documentId: ID_TEXT, version, text: text.replace('a: 1', 'a: 9') };
    await expect(writer.saveDocument(name, edited)).rejects.toMatchObject({ code: 'DATABASE_ROW_CHANGED' });
    await expect(writer.deleteDocument(name, edited)).rejects.toMatchObject({ code: 'DATABASE_ROW_CHANGED' });

    expect((await bytes()).equals(before)).toBe(true);
  });

  it('notices that someone else deleted it', async () => {
    const { name, collection } = await storeOne(mongo, { _id: ID, a: 1 });
    const { text, version } = await writer.readDocument(name, ID_TEXT);
    await collection.deleteOne({});

    const edited = { documentId: ID_TEXT, version, text: text.replace('a: 1', 'a: 9') };
    for (const attempt of [
      () => writer.saveDocument(name, edited),
      () => writer.deleteDocument(name, edited),
      () => writer.readDocument(name, ID_TEXT),
    ])
      await expect(attempt()).rejects.toMatchObject({ code: 'DATABASE_ROW_CHANGED' });

    expect(await collection.countDocuments()).toBe(0);
  });

  it.each<[string, unknown, unknown]>([
    ['a value', 'x', 'y'],
    ['only capital letters', 'x', 'X'],
    ['the type of a number', new Int32(1), new Double(1)],
    ['a list that holds the old value', 'x', ['x']],
    ['null, and the field is gone', null, undefined],
    [
      'order',
      new Map([
        ['a', 1],
        ['b', 2],
      ]),
      new Map([
        ['b', 2],
        ['a', 1],
      ]),
    ],
  ])('misses a document that changes in the very last moment: %s', async (_case, before, after) => {
    const table = `strict${crypto.randomUUID()}`;
    // In such a collection "x" and "X" are the same for a plain filter.
    await mongo.admin.db('shop').createCollection(table, { collation: { locale: 'en', strength: 1 } });
    const collection = mongo.admin.db('shop').collection(table);
    await collection.insertOne(
      new Map<string, unknown>([
        ['_id', ID],
        ['v', before],
      ]),
      { forceServerObjectId: true },
    );
    const [found]: unknown[] = await collection.find({}, { raw: true }).toArray();
    const stored = readStoredDocument(Buffer.from(found instanceof Uint8Array ? found : []));
    const plan = planUpdate(stored, `{ _id: ObjectId("${ID.toHexString()}"), v: "mine" }`);
    await collection.updateOne({}, after === undefined ? { $unset: { v: '' } } : { $set: { v: after } });

    const missed = await collection.updateOne(plan?.filter ?? {}, plan?.update ?? {}, { collation: EXACT });
    expect(missed.matchedCount).toBe(0);
    await collection.updateOne({}, { $set: { v: before } });
    expect(
      (await collection.updateOne(plan?.filter ?? {}, plan?.update ?? {}, { collation: EXACT })).matchedCount,
    ).toBe(1);
  });

  it('misses a document that gets another field in the last moment before it is deleted', async () => {
    const { collection, bytes } = await storeOne(mongo, everything(1));
    const filter = planDelete(readStoredDocument(await bytes()));
    await collection.updateOne({}, { $set: { more: 1 } });

    expect((await collection.deleteOne(filter, { collation: EXACT })).deletedCount).toBe(0);
    await collection.updateOne({}, { $unset: { more: '' } });
    expect((await collection.deleteOne(filter, { collation: EXACT })).deletedCount).toBe(1);
  });
});
