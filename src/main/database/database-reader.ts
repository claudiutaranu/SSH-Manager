import type { Duplex } from 'node:stream';

import type { DatabaseOverview, DatabaseSchema, DatabaseTable, TableName, TableStructure } from '@shared/database.js';
import type { StopQuery } from './unfinished-queries.js';
import type { DatabaseLogin } from '../vault/vault-schema.js';

export const EXPORT_SECONDS = 15 * 60;

export type ReaderOptions = {
  login: DatabaseLogin;
  openStream: () => Promise<Duplex>;
  /** Receives a query that may still be running, when the server could not be told to stop it. */
  onUnfinished: (stop: StopQuery) => void;
};

/** What every kind of database can tell. */
export type DatabaseReader = {
  /** Fails when the address or the login is wrong. */
  check: () => Promise<void>;
  overview: () => Promise<DatabaseOverview>;
  tables: (database: string) => Promise<DatabaseTable[]>;
  structure: (name: TableName) => Promise<TableStructure>;
  schema: (database: string) => Promise<DatabaseSchema>;
  /**
   * For good: whatever is still waiting fails at once instead of connecting again. The answer comes
   * when the server was told about it too, and is never a failure.
   */
  dispose: () => Promise<void>;
};
