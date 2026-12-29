import {
  BSON,
  Long,
  type AggregationCursor,
  type Collection,
  type Document,
  type FindCursor,
  type MongoClient,
} from 'mongodb';

import {
  DOCUMENTS_PER_PAGE,
  type DatabaseOverview,
  type DatabaseRef,
  type DatabaseResult,
  type DatabaseSchema,
  type DatabaseTable,
  type DocumentExport,
  type DocumentPage,
  type DocumentRequest,
  type TableName,
  type TableStructure,
} from '@shared/database.js';
import { writeWholeFile } from '../../files/write-whole-file.js';
import { EXPORT_SECONDS, type DatabaseReader, type ReaderOptions } from '../database-reader.js';
import { shorten } from '../shorten.js';
import { describeFields, type FieldSummary } from './describe-fields.js';
import { formatShellText } from './format-shell-text.js';
import { guessReferences } from './guess-references.js';
import { MongoConnection } from './mongo-connection.js';
import { readQuery, type ReadyQuery } from './read-query.js';
import { toGrid } from './to-grid.js';

const MILLISECONDS_PER_SECOND = 1000;
const QUERY_MS = 30 * MILLISECONDS_PER_SECOND;
const EXPORT_MS = EXPORT_SECONDS * MILLISECONDS_PER_SECOND;
/** Added to the time limit of the server before this side gives up. */
const GRACE_MS = 10 * MILLISECONDS_PER_SECOND;
const STRUCTURE_SAMPLE = 200;
const SCHEMA_SAMPLE = 30;
const PARALLEL_QUESTIONS = 3;
/** In what the server says about its plan: it reads everything first, then sorts. Views say it with a $. */
const SORTING_STAGE = /"stage":"SORT"|"\$sort"/;
const MAX_DOCUMENT_LENGTH = 100_000;
/** They describe the server itself. */
const SYSTEM_DATABASES = new Set(['admin', 'config', 'local']);
const SYSTEM_COLLECTION = /^system\./;

type CollectionInfo = { name: string; isView: boolean };
type FindOptions = { skip?: number; limit?: number; maxTimeMS: number };

function toResult(names: readonly string[], rows: (string | null)[][]): DatabaseResult {
  return {
    columns: names.map((name) => ({ name, isNumber: false })),
    rows,
    isCut: false,
    milliseconds: 0,
    shortenedCells: [],
  };
}

/** Exact, unlike the text on the screen: the number 1 can be stored in several ways. */
export function toDocumentId(id: unknown): string {
  return BSON.EJSON.stringify(id, { relaxed: false });
}

function shortenDocument(text: string): string {
  return shorten(text, MAX_DOCUMENT_LENGTH);
}

/**
 * Documents that are equal in the sorted field have no fixed order, so some would be shown twice and
 * others never. The _id settles it. Where an index gives the order it is fixed already, and asking
 * for more would make the server sort the whole collection.
 */
async function settleOrder(collection: Collection, query: ReadyQuery): Promise<ReadyQuery> {
  if (query.type !== 'find' || query.sort === null || '_id' in query.sort) return query;
  const plan = await openCursor(collection, query, { maxTimeMS: QUERY_MS }).explain('queryPlanner');
  return SORTING_STAGE.test(JSON.stringify(plan)) ? { ...query, sort: { ...query.sort, _id: 1 } } : query;
}

function openCursor(collection: Collection, query: ReadyQuery, options: FindOptions): FindCursor | AggregationCursor {
  const { skip = 0, limit = 0, maxTimeMS } = options;
  if (query.type === 'find') {
    const cursor = collection.find(query.filter, { maxTimeMS }).skip(skip).limit(limit);
    return query.sort ? cursor.sort(query.sort) : cursor;
  }
  const paging = [...(skip > 0 ? [{ $skip: skip }] : []), ...(limit > 0 ? [{ $limit: limit }] : [])];
  return collection.aggregate([...query.pipeline, ...paging], { maxTimeMS });
}

function toOneLine(value: unknown): string {
  return formatShellText(value).replaceAll(/\s+/g, ' ');
}

function hasLargeNumber(value: unknown): boolean {
  if (value instanceof Long) return !Number.isSafeInteger(value.toNumber());
  // Other values of MongoDB hold no numbers that could be rounded, and bytes would be looked at one by one.
  if (typeof value !== 'object' || value === null || '_bsontype' in value) return false;
  return Object.values(value).some(hasLargeNumber);
}

/** One line that mongoimport can read back. The short form would round numbers beyond 2^53. */
function toJsonLine(document: Document): string {
  return `${BSON.EJSON.stringify(document, { relaxed: !hasLargeNumber(document) })}\n`;
}

/** Asks a few at a time, and answers in the order of the items. */
async function mapInParallel<Item, Result>(
  items: readonly Item[],
  ask: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results: Result[] = [];
  // Shared by all workers, so each takes the next item that nobody has taken.
  const waiting = items.entries();
  const work = async (): Promise<void> => {
    for (const [index, item] of waiting) results[index] = await ask(item);
  };
  await Promise.all(Array.from({ length: PARALLEL_QUESTIONS }, work));
  return results;
}

/** Reads MongoDB. It knows no command that writes, and refuses the two stages of a pipeline that do. */
export class MongoReader implements DatabaseReader {
  private readonly connection: MongoConnection;
  private readonly exporting = new Set<MongoConnection>();

  constructor(private readonly options: ReaderOptions) {
    this.connection = new MongoConnection(options, QUERY_MS + GRACE_MS);
  }

  async check(): Promise<void> {
    await this.listDatabases();
  }

  async overview(): Promise<DatabaseOverview> {
    const names = await this.listDatabases();
    const version = await this.connection.run(async (client) => {
      const info = await client.db('admin').command({ buildInfo: 1 });
      return String(info.version);
    });
    return { version, databases: names.filter((name) => !SYSTEM_DATABASES.has(name)).sort() };
  }

  async tables(database: string): Promise<DatabaseTable[]> {
    const collections = await this.listCollections(database);
    return mapInParallel(collections, async ({ name, isView }) => {
      if (isView) return { name, isView, rowCount: null };
      const rowCount = await this.connection.run((client) =>
        client.db(database).collection(name).estimatedDocumentCount({ maxTimeMS: QUERY_MS }),
      );
      return { name, isView, rowCount };
    });
  }

  async structure(name: TableName): Promise<TableStructure> {
    const documents = await this.sample(name, STRUCTURE_SAMPLE);
    const fields = describeFields(documents).map(({ path, types, documentCount }) => [
      path,
      types.join(', '),
      `${Math.round((documentCount / documents.length) * 100)}%`,
    ]);
    return {
      columns: toResult(['Field', 'Types', `In ${documents.length} sampled documents`], fields),
      indexes: toResult(['Name', 'Keys', 'Options'], await this.describeIndexes(name)),
    };
  }

  async schema(database: string): Promise<DatabaseSchema> {
    const collections = (await this.listCollections(database)).filter(({ isView }) => !isView);
    const described = await mapInParallel(collections, async ({ name }): Promise<[string, FieldSummary[]]> => [
      name,
      describeFields(await this.sample({ database, table: name }, SCHEMA_SAMPLE)),
    ]);
    const tables = described.map(([name, fields]) => ({
      name,
      columns: fields.map(({ path, types }) => ({ name: path, type: types.join(', '), isPrimary: path === '_id' })),
    }));
    return { tables, relations: guessReferences(new Map(described)) };
  }

  async documents({ database, table, query, page }: Omit<DocumentRequest, keyof DatabaseRef>): Promise<DocumentPage> {
    const ready = readQuery(query);
    const startedAt = performance.now();
    // One more than a page tells whether there is a next one.
    const options = { skip: page * DOCUMENTS_PER_PAGE, limit: DOCUMENTS_PER_PAGE + 1, maxTimeMS: QUERY_MS };
    const found = await this.connection.run(async (client) => {
      const collection = client.db(database).collection(table);
      return openCursor(collection, await settleOrder(collection, ready), options).toArray();
    });
    const shown = found.slice(0, DOCUMENTS_PER_PAGE);
    return {
      documents: shown.map((document) => shortenDocument(formatShellText(document))),
      ids: ready.type === 'find' ? shown.map(({ _id: id }) => toDocumentId(id)) : [],
      grid: toGrid(shown, shortenDocument),
      isCut: found.length > DOCUMENTS_PER_PAGE,
      milliseconds: Math.round(performance.now() - startedAt),
    };
  }

  /** Writes every document, one on each line. Answers with their number. */
  async exportDocuments(request: Omit<DocumentExport, keyof DatabaseRef>, path: string): Promise<number> {
    const { database, table, query } = request;
    const ready = readQuery(query);
    // A connection of its own, because it may be silent for much longer.
    const connection = new MongoConnection(this.options, EXPORT_MS + GRACE_MS);
    this.exporting.add(connection);
    let count = 0;
    try {
      await writeWholeFile(path, (write) =>
        connection.run(async (client) => {
          const collection = client.db(database).collection(table);
          const documents: AsyncIterable<Document> = openCursor(collection, ready, { maxTimeMS: EXPORT_MS });
          for await (const document of documents) {
            await write(toJsonLine(document));
            count += 1;
          }
        }),
      );
      return count;
    } finally {
      this.exporting.delete(connection);
      connection.dispose();
    }
  }

  /** The server itself notices that nobody waits any more, and stops. */
  dispose(): Promise<void> {
    for (const connection of [this.connection, ...this.exporting]) connection.dispose();
    return Promise.resolve();
  }

  private listDatabases(): Promise<string[]> {
    return this.connection.run(async (client: MongoClient) => {
      const { databases } = await client
        .db('admin')
        .admin()
        .listDatabases({ nameOnly: true, authorizedDatabases: true });
      return databases.map(({ name }) => name);
    });
  }

  private listCollections(database: string): Promise<CollectionInfo[]> {
    return this.connection.run(async (client) => {
      const options = { nameOnly: true, authorizedCollections: true };
      const found = await client.db(database).listCollections({}, options).toArray();
      return found
        .filter(({ name }) => !SYSTEM_COLLECTION.test(name))
        .map(({ name, type }) => ({ name, isView: type === 'view' }))
        .sort((left, right) => left.name.localeCompare(right.name, 'en'));
    });
  }

  private sample({ database, table }: TableName, size: number): Promise<Document[]> {
    return this.connection.run((client) =>
      client
        .db(database)
        .collection(table)
        .aggregate([{ $sample: { size } }], { maxTimeMS: QUERY_MS })
        .toArray(),
    );
  }

  /** None for views, which have no indexes. */
  private async describeIndexes({ database, table }: TableName): Promise<string[][]> {
    const collections = await this.listCollections(database);
    if (collections.find(({ name }) => name === table)?.isView !== false) return [];
    const indexes = await this.connection.run((client) => client.db(database).collection(table).indexes());
    return indexes.map(({ name, key, unique, sparse, expireAfterSeconds, partialFilterExpression }) => [
      name ?? '',
      toOneLine(key),
      [
        ...(unique === true ? ['unique'] : []),
        ...(sparse === true ? ['sparse'] : []),
        ...(expireAfterSeconds === undefined ? [] : [`documents are removed after ${expireAfterSeconds} s`]),
        ...(partialFilterExpression ? [`only for ${toOneLine(partialFilterExpression)}`] : []),
      ].join(', '),
    ]);
  }
}
