import type { DatabaseOverview, DatabaseResult, DatabaseTable, TableName, TableStructure } from '@shared/database.js';

/** Runs a query in one certain database. */
export type Ask = (sql: string, maxRows?: number) => Promise<DatabaseResult>;

/** The questions that every kind of server wants to be asked in its own way. */
export type Dialect = {
  overview: (ask: Ask) => Promise<DatabaseOverview>;
  tables: (ask: Ask, database: string) => Promise<DatabaseTable[]>;
  /** Empty for views, and for tables without one. */
  primaryKey: (ask: Ask, name: TableName) => Promise<string[]>;
  /** What to order by when there is no primary key: everything in the row, so only identical rows are equal. */
  wholeRow: (ask: Ask, name: TableName) => Promise<string[]>;
  structure: (ask: Ask, name: TableName) => Promise<TableStructure>;
  /** Answers with: table, column, type, and PRI or UNI for a key over this column alone or a part of the primary key. */
  schemaColumns: string;
  /** Answers with: table, name of the key, column, target table, target column. */
  schemaForeignKeys: string;
};

/** What the table is called inside the query for one page. */
export const PAGE_ALIAS = 'page_row';
/** More than any table can have. */
export const MAX_COLUMNS = 10_000;

export function firstCells({ rows }: DatabaseResult): string[] {
  return rows.flatMap(([cell]) => cell ?? []);
}
