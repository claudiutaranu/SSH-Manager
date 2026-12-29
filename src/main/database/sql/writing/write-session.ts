import type { DatabaseCell, TableName } from '@shared/database.js';
import type { EditableColumn, RowValues } from '@shared/database-changes.js';
import type { StopQuery } from '../../unfinished-queries.js';
import type { Quoting } from './sql-tokens.js';

/** How long to wait for rows that someone else is changing. */
export const LOCK_WAIT_SECONDS = 10;
export const STATEMENT_SECONDS = 30;
/** The server ends a silent connection after this, in case it never hears that this side is gone. */
export const IDLE_SECONDS = 120;

export type Target = { name: TableName; columns: readonly EditableColumn[] };
/** The server stored something else than what was typed, without calling it an error. */
export type AlteredValue = { column: string; typed: DatabaseCell; stored: DatabaseCell };
export type RowOutcome = { affectedRows: number; altered: AlteredValue | null };

/** One transaction on a connection of its own. Nothing stays unless `commit` is reached. */
export type WriteSession = {
  begin: () => Promise<void>;
  quoting: () => Promise<Quoting>;
  /** Reads rows by their key, exactly as they are shown, and keeps everyone else from changing them. */
  lockRows: (target: Target, key: RowValues, columns: readonly string[]) => Promise<DatabaseCell[][]>;
  update: (target: Target, key: RowValues, after: RowValues) => Promise<RowOutcome>;
  insert: (target: Target, values: RowValues) => Promise<RowOutcome>;
  remove: (target: Target, key: RowValues) => Promise<RowOutcome>;
  /** Runs one command as it is written. Answers with the number of rows. */
  run: (sql: string) => Promise<number>;
  /** Fails when the server has ended the transaction on its own. */
  assertStillOpen: () => Promise<void>;
  commit: () => Promise<void>;
  /** Whether a failed commit certainly saved nothing. */
  isUndoneBy: (commitError: unknown) => boolean;
  /** Whether really everything was undone. */
  rollback: () => Promise<boolean>;
  stopQuery: StopQuery;
};

export function columnOf({ columns }: Target, name: string): EditableColumn {
  const column = columns.find((item) => item.name === name);
  if (!column) throw new Error(`Unknown column ${name}`);
  return column;
}
