import { z } from 'zod';

export const ROWS_PER_PAGE = 100;
export const DOCUMENTS_PER_PAGE = 20;

const DATABASE_ENGINES = ['mysql', 'postgresql', 'mongodb'] as const;
export type DatabaseEngine = (typeof DATABASE_ENGINES)[number];
export type SqlEngine = Exclude<DatabaseEngine, 'mongodb'>;
export const databaseEngineSchema = z.enum(DATABASE_ENGINES);
export const DEFAULT_DATABASE_PORTS: Record<DatabaseEngine, number> = {
  mysql: 3306,
  postgresql: 5432,
  mongodb: 27_017,
};

/** The address as the server itself sees it, which is usually the server itself. */
const databaseLoginFields = z.strictObject({
  /** Null for a new one. */
  id: z.uuid().nullable(),
  engine: databaseEngineSchema,
  hostname: z
    .string()
    .trim()
    .regex(/^[^\s\p{Cc}]+$/u, 'Invalid address')
    .max(255),
  port: z.int('Invalid port').min(1, 'Invalid port').max(65_535, 'Invalid port'),
  /** Only MongoDB can work without one. */
  username: z.string().trim().max(255),
  /** Empty while editing means "keep the saved password". */
  password: z.string().max(1024),
  /** For PostgreSQL the one to open first, for MongoDB the one that knows the user. Empty means the usual one. */
  database: z.string().trim().max(255),
  /** Off unless the user turned it on for this one. Everything else about databases only reads. */
  allowsChanges: z.boolean(),
});

const NAMELESS = { path: ['username'], error: 'Enter a username' };

function hasNeededName({
  engine,
  username,
}: Pick<z.infer<typeof databaseLoginFields>, 'engine' | 'username'>): boolean {
  return username !== '' || engine === 'mongodb';
}

export const databaseLoginSchema = databaseLoginFields.refine(hasNeededName, NAMELESS);
export const saveDatabaseLoginSchema = databaseLoginFields
  .extend({ sessionId: z.uuid() })
  .refine(hasNeededName, NAMELESS);

export type DatabaseLoginInput = z.infer<typeof databaseLoginFields>;

/** Never contains the password. */
export type DatabaseLoginSummary = Omit<DatabaseLoginInput, 'password' | 'id'> & { id: string };
/** Such as "app@127.0.0.1:3306". */
export function nameAccount({ username, hostname, port }: DatabaseLoginSummary): string {
  return `${username === '' ? '' : `${username}@`}${hostname}:${port}`;
}

/** MongoDB can know two users of one name, each in a database of its own. */
export type DatabaseAccount = Pick<DatabaseLoginInput, 'engine' | 'hostname' | 'port' | 'username' | 'database'>;

export function isSameAccount(left: DatabaseAccount, right: DatabaseAccount): boolean {
  return (['engine', 'hostname', 'port', 'username', 'database'] as const).every((part) => left[part] === right[part]);
}

/** One host can have several databases, such as MySQL next to MongoDB. */
export type DatabaseRef = { sessionId: string; loginId: string };
export type DatabaseOverview = { version: string; databases: string[] };
/** The number of rows is the server's own estimate, and unknown for views. */
export type DatabaseTable = { name: string; isView: boolean; rowCount: number | null };
export type DatabaseColumn = { name: string; isNumber: boolean };
/** Text as the server writes it. Null is a missing value, unlike an empty text. */
export type DatabaseCell = string | null;
/** Cut means that there are more rows than those listed here. */
export type DatabaseResult = {
  columns: DatabaseColumn[];
  rows: DatabaseCell[][];
  isCut: boolean;
  milliseconds: number;
  /** Row and column of every value that is not here as a whole. */
  shortenedCells: [row: number, column: number][];
};
export type TableStructure = { columns: DatabaseResult; indexes: DatabaseResult };
export type TableName = { database: string; table: string };
export type TableRef = TableName & DatabaseRef;
export type RowSort = { column: string; isDescending: boolean };
/** Pages are counted from 0. */
export type TablePage = TableRef & { page: number; sort: RowSort | null };

/** Written as in the MongoDB shell. An empty filter or sort asks for nothing special. */
export type DocumentQuery = { type: 'find'; filter: string; sort: string } | { type: 'aggregate'; pipeline: string };
export type DocumentExport = TableRef & { query: DocumentQuery };
/** Pages are counted from 0. */
export type DocumentRequest = DocumentExport & { page: number };
/** Every document is one text, and once more a row of the grid. Cut means that there are more of them. */
export type DocumentPage = {
  documents: string[];
  /** Their _id, in the exact notation of MongoDB. Empty for the result of a pipeline, which may be no stored document. */
  ids: string[];
  grid: Pick<DatabaseResult, 'columns' | 'rows'>;
  isCut: boolean;
  milliseconds: number;
};

export type SchemaColumn = { name: string; type: string; isPrimary: boolean };
export type SchemaTable = { name: string; columns: SchemaColumn[] };
/** Every row of `table` points to a row of `targetTable`. */
export type SchemaRelation = {
  table: string;
  columns: string[];
  targetTable: string;
  targetColumns: string[];
  /** At most one row points to each target. */
  isOneToOne: boolean;
  /** The database does not know this relation. It is likely, going by the names of the columns. */
  isGuessed: boolean;
};
export type DatabaseSchema = { tables: SchemaTable[]; relations: SchemaRelation[] };
