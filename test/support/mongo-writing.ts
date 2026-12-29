import { randomUUID } from 'node:crypto';

import { BSON, type Collection, type Document } from 'mongodb';

import type { ReaderOptions } from '@main/database/database-reader.js';
import type { DocumentWriter } from '@main/database/database-writer.js';
import { createMongoWriter } from '@main/database/mongo/mongo-writer.js';
import type { TableName } from '@shared/database.js';
import { ADMIN_PASSWORD, type MongoSandbox } from './mongo-fixture.js';

export type WrittenCollection = {
  name: TableName;
  collection: Collection;
  /** The exact bytes of the only document. */
  bytes: () => Promise<Buffer>;
};

export function createWriter(openStream: ReaderOptions['openStream'], username = 'app'): DocumentWriter {
  const login = {
    id: randomUUID(),
    allowsChanges: true,
    engine: 'mongodb' as const,
    hostname: '127.0.0.1',
    port: 1,
    username,
    password: username === '' ? '' : ADMIN_PASSWORD,
    database: '',
  };
  return createMongoWriter({ login, openStream, onUnfinished: () => undefined });
}

/** A new collection with one document. A map keeps the order of its fields. */
export async function storeOne(
  { admin }: Pick<MongoSandbox, 'admin'>,
  document: Document | Map<string, unknown>,
): Promise<WrittenCollection> {
  const name = { database: 'shop', table: `c${randomUUID()}` };
  const collection = admin.db(name.database).collection(name.table);
  await collection.insertOne(document, { forceServerObjectId: true });
  return {
    name,
    collection,
    bytes: async () => {
      const [found]: unknown[] = await collection.find({}, { raw: true }).toArray();
      return found instanceof Uint8Array ? Buffer.from(found) : Buffer.alloc(0);
    },
  };
}

export function bytesOf(document: Document | Map<string, unknown>): Buffer {
  return Buffer.from(BSON.serialize(document));
}
