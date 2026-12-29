import { connect } from 'node:net';

import { BSON, DBRef, Double, Int32, Long, ObjectId, UUID, type Document } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';

import type { DocumentWriter } from '@main/database/database-writer.js';
import { createCuttableStreams } from '@support/cut-stream.js';
import { hasMongo, startMongo, startReplicaSet, type MongoSandbox } from '@support/mongo-fixture.js';
import { createWriter, storeOne } from '@support/mongo-writing.js';

const PORT = 33_991;
const REPLICA_PORT = 33_992;
const ID = new ObjectId('65a1b2c3d4e5f60718293a4b');
const ID_TEXT = `{"$oid":"${ID.toHexString()}"}`;

const idTextOf = (id: unknown): string => BSON.EJSON.stringify(id, { relaxed: false });

describe.skipIf(!hasMongo)('Limits of changing documents of MongoDB', () => {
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

  it.each<[string, unknown]>([
    ['text', 'a"b'],
    ['whole number', new Int32(1)],
    ['fraction', new Double(1.5)],
    ['long', Long.fromString('9007199254740993')],
    ['null', null],
    ['date', new Date(5)],
    ['uuid', new UUID('0189d4c2-7c1e-7a4b-9f43-0123456789ab')],
    ['object', { shop: new Int32(1), day: { nr: Long.fromNumber(2) } }],
    ['reference', new DBRef('users', ID)],
  ])('changes and deletes exactly the document with an _id of the kind: %s', async (_case, id) => {
    const { name, collection } = await storeOne(
      mongo,
      new Map<string, unknown>([
        ['_id', id],
        ['a', 1],
      ]),
    );
    await collection.insertOne({ a: 1 });
    const documentId = idTextOf(id);

    const { text, version } = await writer.readDocument(name, documentId);
    await writer.saveDocument(name, { documentId, version, text: text.replace(/a: 1\n\}$/, 'a: 2\n}') });
    expect(await collection.countDocuments({ a: 2 })).toBe(1);
    const newest = await writer.readDocument(name, documentId);
    await writer.deleteDocument(name, { documentId, version: newest.version });

    expect(await collection.find({}, { projection: { _id: 0 } }).toArray()).toEqual([{ a: 1 }]);
  });

  it('finds 1.0 by its own name, and by the one that the list of documents gives it', async () => {
    const { name } = await storeOne(mongo, { _id: new Double(1), a: 1 });

    await expect(writer.readDocument(name, '{"$numberDouble":"1.0"}')).resolves.toBeDefined();
    await expect(writer.readDocument(name, '{"$numberInt":"1"}')).resolves.toBeDefined();
    await expect(writer.readDocument(name, '{"$numberLong":"1"}')).rejects.toMatchObject({
      code: 'DATABASE_ROW_CHANGED',
    });
  });

  it.each([
    '{"$gt":""}',
    '{"$ne":null}',
    '{"$exists":true}',
    '{"$in":["a"]}',
    '{"$regularExpression":{"pattern":".","options":""}}',
  ])('takes an _id for a value, never for a question: %s', async (documentId) => {
    const { name, collection } = await storeOne(mongo, { _id: 'a', a: 1 });
    const { version } = await writer.readDocument(name, '"a"');

    await expect(writer.readDocument(name, documentId)).rejects.toThrow();
    await expect(writer.deleteDocument(name, { documentId, version })).rejects.toThrow();

    expect(await collection.countDocuments()).toBe(1);
  });

  it.each(['', 'a', '{', '{"$oid":"5"}', ' "a"', '{"$numberInt":"1","x":1}'])(
    'refuses an _id that is not in the exact notation: %s',
    async (documentId) => {
      const { name } = await storeOne(mongo, { _id: 'a' });

      await expect(writer.readDocument(name, documentId)).rejects.toMatchObject({ code: 'DATABASE_CHANGE_REFUSED' });
    },
  );

  it.each(['$set: { a: 5 }', '$where: "true"', '"b.c": 1', '"$a": 1'])(
    'never takes the name of a field for a command: %s',
    async (field) => {
      const { name, bytes } = await storeOne(mongo, { _id: ID, a: 1, b: { c: 0 } });
      const before = await bytes();
      const { text, version } = await writer.readDocument(name, ID_TEXT);
      const edited = text.replace(/\n\}$/, `,\n  ${field}\n}`);

      await expect(writer.saveDocument(name, { documentId: ID_TEXT, version, text: edited })).rejects.toMatchObject({
        code: 'DATABASE_CHANGE_REFUSED',
      });
      await expect(
        writer.saveDocument(name, { documentId: null, version: null, text: `{ ${field} }` }),
      ).rejects.toThrow();

      expect((await bytes()).equals(before)).toBe(true);
    },
  );

  it('stores text and objects that look like expressions as they are', async () => {
    const { name, collection } = await storeOne(mongo, { _id: ID, a: '$b', b: 1 });
    const { text, version } = await writer.readDocument(name, ID_TEXT);

    await writer.saveDocument(name, {
      documentId: ID_TEXT,
      version,
      text: text.replace('"$b"', () => '["$$ROOT", { x: "$b" }]'),
    });

    expect((await collection.findOne())?.a).toEqual(['$$ROOT', { x: '$b' }]);
  });

  it('adds a document, with or without an _id, but never over another one', async () => {
    const { name, collection } = await storeOne(mongo, { _id: 'first' });
    const add = (text: string): Promise<string> => writer.saveDocument(name, { documentId: null, version: null, text });

    const made = await add('{ "2": 1, "1": 1.5, a: "x" }');
    const chosen = await add('{ a: "y", _id: { day: 1, shop: NumberLong(2) } }');
    await expect(add('{ _id: "first", a: "z" }')).rejects.toMatchObject({ code: 'DATABASE_CHANGE_REFUSED' });

    expect(made).toMatch(/^\{"\$oid":"[0-9a-f]{24}"\}$/);
    expect((await writer.readDocument(name, made)).text).toMatch(
      /^\{\n {2}_id: ObjectId\(.*\),\n {2}"2": 1,\n {2}"1": 1.5,/,
    );
    expect(chosen).toBe('{"day":{"$numberInt":"1"},"shop":{"$numberLong":"2"}}');
    await expect(writer.readDocument(name, chosen)).resolves.toBeDefined();
    expect(await collection.countDocuments()).toBe(3);
    expect(await collection.findOne({ a: 'z' })).toBeNull();
  });

  it('tells why the server refused a change', async () => {
    const { name, collection } = await storeOne(mongo, { _id: ID, a: 1 });
    await collection.createIndex({ a: 1 }, { unique: true });
    await collection.insertOne({ a: 2 });
    const { text, version } = await writer.readDocument(name, ID_TEXT);

    const saving = writer.saveDocument(name, { documentId: ID_TEXT, version, text: text.replace('a: 1', 'a: 2') });

    await expect(saving).rejects.toMatchObject({ code: 'DATABASE_CHANGE_REFUSED' });
    await expect(saving).rejects.toThrow('Nothing was saved. The same value exists already');
  });

  it('refuses views, time series, system collections and those that are gone', async () => {
    const shop = mongo.admin.db('shop');
    await shop.collection('base').insertOne({ _id: ID });
    await shop.createCollection('view', { viewOn: 'base', pipeline: [] });
    await shop.createCollection('series', { timeseries: { timeField: 't' } });
    const add = (database: string, table: string): Promise<string> =>
      writer.saveDocument(
        { database, table },
        { documentId: null, version: null, text: '{ t: ISODate("2026-01-01") }' },
      );

    await expect(writer.readDocument({ database: 'shop', table: 'view' }, ID_TEXT)).rejects.toThrow('This is a view');
    await expect(add('shop', 'view')).rejects.toThrow('This is a view');
    await expect(add('shop', 'series')).rejects.toThrow('time series');
    await expect(add('shop', 'system.js')).rejects.toThrow('server itself');
    await expect(add('admin', 'x')).rejects.toThrow('server itself');
    await expect(add('shop', 'gone')).rejects.toThrow('not there any more');
    expect(await shop.listCollections({ name: 'gone' }).toArray()).toEqual([]);
  });

  it('refuses to edit a document that is too large', async () => {
    const { name } = await storeOne(mongo, { _id: ID, a: 'x'.repeat(2 * 1024 * 1024) });

    await expect(writer.readDocument(name, ID_TEXT)).rejects.toThrow('too large');
  });

  it.each(['update', 'insert', 'delete'])(
    'says that the outcome of "%s" is unknown when the answer is lost',
    async (command) => {
      const { name, collection } = await storeOne(mongo, { _id: ID, a: 1 });
      const streams = createCuttableStreams(PORT);
      const cutWriter = createWriter(streams.open);
      const { text, version } = await cutWriter.readDocument(name, ID_TEXT);
      streams.loseAnswerTo(command);

      const changing = {
        update: () =>
          cutWriter.saveDocument(name, { documentId: ID_TEXT, version, text: text.replace('a: 1', 'a: 2') }),
        insert: () => cutWriter.saveDocument(name, { documentId: null, version: null, text: '{ _id: "new" }' }),
        delete: () => cutWriter.deleteDocument(name, { documentId: ID_TEXT, version }),
      }[command];
      await expect(changing?.()).rejects.toMatchObject({ code: 'DATABASE_CHANGE_UNKNOWN' });

      // It was done, and is not done again.
      const expected = { update: [{ _id: ID, a: 2 }], insert: [{ _id: ID, a: 1 }, { _id: 'new' }], delete: [] }[
        command
      ];
      expect(await collection.find<Document>({}).toArray()).toEqual(expected);
      expect(streams.countOf(command)).toBe(1);
      // The next change opens a new connection.
      await expect(
        cutWriter.saveDocument(name, { documentId: null, version: null, text: '{}' }),
      ).resolves.toBeDefined();
      await cutWriter.dispose();
    },
  );

  it('fails without a crash after it was closed', async () => {
    const closed = createWriter(() => Promise.resolve(connect(PORT, '127.0.0.1')));
    const { name } = await storeOne(mongo, { _id: ID });
    const reading = closed.readDocument(name, ID_TEXT);
    await closed.dispose();

    await expect(reading).rejects.toMatchObject({ code: 'DATABASE_CLOSED' });
    await expect(closed.readDocument(name, ID_TEXT)).rejects.toMatchObject({ code: 'DATABASE_CLOSED' });
  });
});

describe.skipIf(!hasMongo)('Changing documents of a replica set', () => {
  it('sends a change again when its answer was lost, and the server does it only once', async () => {
    const mongo = await startReplicaSet(REPLICA_PORT);
    onTestFinished(mongo.stop);
    const { name, collection } = await storeOne(mongo, { _id: ID, a: 1 });
    const streams = createCuttableStreams(REPLICA_PORT);
    const writer = createWriter(streams.open, '');
    await writer.readDocument(name, ID_TEXT);
    streams.loseAnswerTo('insert');

    await writer.saveDocument(name, { documentId: null, version: null, text: '{ a: 2 }' });

    expect(streams.countOf('insert')).toBe(2);
    expect(await collection.countDocuments()).toBe(2);
    await writer.dispose();
  });
});
