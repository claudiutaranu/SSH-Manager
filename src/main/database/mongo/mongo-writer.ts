import { createHash } from 'node:crypto';

import {
  BSON,
  MongoServerError,
  MongoWriteConcernError,
  ObjectId,
  type Collection,
  type Document,
  type MongoClient,
} from 'mongodb';

import type { TableName } from '@shared/database.js';
import type { EditableDocument } from '@shared/database-changes.js';
import { AppError } from '../../app-error.js';
import type { ReaderOptions } from '../database-reader.js';
import type { DocumentWriter } from '../database-writer.js';
import { readStoredDocument, toSendableFields, type StoredDocument } from './bson-tree.js';
import { planDelete, planInsert, planUpdate } from './document-change.js';
import { writeEditText } from './edit-text.js';
import { MongoConnection } from './mongo-connection.js';
import { toMongoError } from './mongo-errors.js';
import { toDocumentId } from './mongo-reader.js';

type ChangedDocument = Parameters<DocumentWriter['saveDocument']>[1];
/** Everything from here on may have reached the server. */
type Send = <Result>(write: () => Promise<Result>) => Promise<Result>;

const MAX_WRITE_MS = 30_000;
/** Added to the time limit of the server before this side gives up. */
const GRACE_MS = 10_000;
const MAX_EDITABLE_LENGTH = 2 * 1024 * 1024;
const DUPLICATE_KEY = 11_000;
/** A server that is stopping or handing over, or that ran out of time, may have finished the change. */
const UNSURE_CODES = new Set<unknown>([50, 64, 89, 91, 189, 262, 6, 7, 9001, 10_107, 11_600, 11_602, 13_435, 13_436]);
const SYSTEM_DATABASES = new Set(['admin', 'config', 'local']);
const SYSTEM_COLLECTION = /^system\./;
/** Other rules could take two texts for the same, such as "a" and "A". */
const EXACT_TEXTS = { locale: 'simple' };

function refuse(message: string, cause?: unknown): AppError {
  return new AppError('DATABASE_CHANGE_REFUSED', message, { cause });
}

function changedMeanwhile(): AppError {
  return new AppError('DATABASE_ROW_CHANGED', 'Someone else changed this document meanwhile. Nothing was changed');
}

function versionOf({ bytes }: StoredDocument): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Objects of this language put such fields first, so nobody could say which _id was meant. */
function hasUncertainOrder(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || '_bsontype' in value) return false;
  const names = Object.keys(value);
  const isUncertain = !Array.isArray(value) && names.length > 1 && names.some((name) => /^\d+$/.test(name));
  return isUncertain || Object.values(value).some(hasUncertainOrder);
}

/** Anything that is not exactly the notation of one value is refused. */
function parseDocumentId(documentId: string): unknown {
  try {
    const id: unknown = BSON.EJSON.parse(documentId, { relaxed: false });
    if (toDocumentId(id) === documentId && !hasUncertainOrder(id)) return id;
  } catch (error) {
    throw refuse('The _id of this document cannot be read', error);
  }
  throw refuse('This kind of _id does not name one document for sure, so it cannot be changed here');
}

/**
 * For the server the numbers 1 and 1.0 are the same _id. The list of documents gets plain numbers from
 * the driver, so there 1.0 is called 1 too, and both names are right for it.
 */
function isCalled(documentId: string, bytes: Buffer): boolean {
  const options = { promoteLongs: false, bsonRegExp: true, validation: { utf8: false } };
  const exact = BSON.deserialize(bytes, { ...options, promoteValues: false });
  const asListed = BSON.deserialize(bytes, options);
  return [exact, asListed].some(({ _id: id }) => toDocumentId(id) === documentId);
}

/** Views and the like are not places where a document can be changed. */
async function openCollection(client: MongoClient, { database, table }: TableName): Promise<Collection> {
  if (SYSTEM_DATABASES.has(database) || SYSTEM_COLLECTION.test(table)) {
    throw refuse('This belongs to the database server itself, so it cannot be changed here');
  }
  const options = { nameOnly: true, authorizedCollections: true, maxTimeMS: MAX_WRITE_MS };
  const [found] = await client.db(database).listCollections({ name: table }, options).toArray();
  if (!found) throw refuse('This collection is not there any more');
  if (found.type === 'view') {
    throw refuse('This is a view: it only shows documents of another collection. Change them there');
  }
  if (found.type === 'timeseries') throw refuse('Documents of a time series cannot be changed one by one');
  return client.db(database).collection(table);
}

async function findStored(collection: Collection, documentId: string): Promise<StoredDocument> {
  const filter: Document = { _id: { $eq: parseDocumentId(documentId) } };
  const found: unknown = await collection.findOne(filter, { raw: true, maxTimeMS: MAX_WRITE_MS });
  if (!(found instanceof Uint8Array)) {
    throw new AppError('DATABASE_ROW_CHANGED', 'This document is not there any more');
  }
  const bytes = Buffer.from(found);
  if (isCalled(documentId, bytes)) return readStoredDocument(bytes);
  throw new AppError('DATABASE_ROW_CHANGED', 'Another document has taken the place of this one');
}

async function findVersion(collection: Collection, { documentId, version }: { documentId: string; version: string }) {
  const stored = await findStored(collection, documentId);
  if (versionOf(stored) === version) return stored;
  throw changedMeanwhile();
}

/** The server looked at the change and said no, so nothing was written. */
function isRefusal(error: unknown): error is MongoServerError {
  return (
    error instanceof MongoServerError &&
    !(error instanceof MongoWriteConcernError) &&
    !UNSURE_CODES.has(error.code) &&
    !error.hasErrorLabel('RetryableWriteError')
  );
}

function assertAcknowledged(isAcknowledged: boolean): void {
  if (!isAcknowledged) throw new Error('The server did not confirm it');
}

/** Changes MongoDB one document at a time, and only when it is still as the user saw it. */
class MongoWriter implements DocumentWriter {
  private readonly connection: MongoConnection;

  constructor(options: ReaderOptions) {
    this.connection = new MongoConnection(options, MAX_WRITE_MS + GRACE_MS);
  }

  readDocument(name: TableName, documentId: string): Promise<EditableDocument> {
    return this.connection.run(async (client) => {
      const stored = await findStored(await openCollection(client, name), documentId);
      const isLarge = stored.bytes.length > MAX_EDITABLE_LENGTH;
      const text = isLarge ? '' : writeEditText(stored);
      if (isLarge || text.length > MAX_EDITABLE_LENGTH) throw refuse('This document is too large to be changed here');
      return { text, version: versionOf(stored) };
    });
  }

  async saveDocument(name: TableName, { documentId, version, text }: ChangedDocument): Promise<string> {
    if (text.length > MAX_EDITABLE_LENGTH) throw refuse('This text is too large to be saved here');
    if (documentId === null) return this.insert(name, text);
    if (version === null) throw refuse('It is not known which version of the document was changed');
    await this.change('The change', async (client, send) => {
      const collection = await openCollection(client, name);
      const plan = planUpdate(await findVersion(collection, { documentId, version }), text);
      if (!plan) return;
      const options = { collation: EXACT_TEXTS, maxTimeMS: MAX_WRITE_MS };
      const result = await send(() => collection.updateOne(plan.filter, plan.update, options));
      assertAcknowledged(result.acknowledged);
      if (result.matchedCount !== 1) throw changedMeanwhile();
    });
    return documentId;
  }

  async deleteDocument(name: TableName, document: { documentId: string; version: string }): Promise<void> {
    await this.change('Deleting', async (client, send) => {
      const collection = await openCollection(client, name);
      const filter = planDelete(await findVersion(collection, document));
      const options = { collation: EXACT_TEXTS, maxTimeMS: MAX_WRITE_MS };
      const result = await send(() => collection.deleteOne(filter, options));
      assertAcknowledged(result.acknowledged);
      if (result.deletedCount !== 1) throw changedMeanwhile();
    });
  }

  dispose(): Promise<void> {
    this.connection.dispose();
    return Promise.resolve();
  }

  private async insert(name: TableName, text: string): Promise<string> {
    const document = planInsert(text, () => new ObjectId());
    const { _id: exactId } = BSON.deserialize(document.bytes, { promoteValues: false, promoteLongs: false });
    const documentId = toDocumentId(exactId);
    const fields = toSendableFields(document);
    await this.change(`Adding the document with _id ${documentId}`, async (client, send) => {
      const collection = await openCollection(client, name);
      // The _id is there already, and a map is not something that the driver could add it to.
      const options = { forceServerObjectId: true, maxTimeMS: MAX_WRITE_MS };
      const result = await send(() => collection.insertOne(fields, options));
      assertAcknowledged(result.acknowledged);
    });
    return documentId;
  }

  /** Once something was sent, only a clear answer of the server tells how it ended. */
  private async change(what: string, work: (client: MongoClient, send: Send) => Promise<void>): Promise<void> {
    const outcome = { isOpen: false };
    const send: Send = async (write) => {
      outcome.isOpen = true;
      try {
        return await write();
      } catch (error) {
        if (!isRefusal(error)) throw error;
        outcome.isOpen = false;
        const reason = error.code === DUPLICATE_KEY ? 'The same value exists already' : 'The database refused it';
        throw refuse(`Nothing was saved. ${reason}: ${toMongoError(error).message}`, error);
      }
    };
    try {
      await this.connection.run((client) => work(client, send));
    } catch (error) {
      if (!outcome.isOpen || (error instanceof AppError && error.code === 'DATABASE_ROW_CHANGED')) throw error;
      const text = `${what} was sent, but the answer of the database never came. It may be done or not: look at it again`;
      throw new AppError('DATABASE_CHANGE_UNKNOWN', text, { cause: error });
    }
  }
}

export function createMongoWriter(options: ReaderOptions): DocumentWriter {
  return new MongoWriter(options);
}
