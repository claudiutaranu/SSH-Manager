import type { DatabaseCell } from '@shared/database.js';
import type { DatabaseClient } from '../database-client.js';
import type { Ask } from '../dialect.js';

const ASK_SECONDS = 30;

/** Reads whole answers through the client that can only read. */
export type ReadRows = (sql: string) => Promise<DatabaseCell[][]>;

export function createAsk(client: DatabaseClient, database: string | null): Ask {
  return async (sql) => {
    const rows: DatabaseCell[][] = [];
    let columns: Awaited<ReturnType<Ask>>['columns'] = [];
    await client.read({
      sql,
      database,
      timeLimitSeconds: ASK_SECONDS,
      onColumns: (found) => {
        columns = found;
      },
      onRow: (cells) => rows.push(cells) > 0,
    });
    return { columns, rows, isCut: false, milliseconds: 0, shortenedCells: [] };
  };
}

export function toReadRows(ask: Ask): ReadRows {
  return async (sql) => (await ask(sql)).rows;
}
