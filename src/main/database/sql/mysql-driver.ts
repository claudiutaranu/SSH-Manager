import { randomUUID } from 'node:crypto';
import type { Duplex } from 'node:stream';

import { createConnection, type Connection, type FieldPacket, type RowDataPacket } from 'mysql2';

import { quoteName } from '@shared/sql-names.js';
import type { StopQuery } from '../unfinished-queries.js';
import type { DatabaseLogin } from '../../vault/vault-schema.js';
import {
  CONNECT_TIMEOUT_MS,
  MILLISECONDS_PER_SECOND,
  type ConnectTarget,
  type DriverConnection,
  type ReadOptions,
} from './database-client.js';
import { toCell, toColumn } from './mysql-cells.js';

const UNKNOWN_VARIABLE = 1193;

export function run(connection: Connection, sql: string): Promise<void> {
  return new Promise((resolve, reject) => {
    connection.query(sql, (error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

function findQueries(connection: Connection, mark: string): Promise<number[]> {
  const sql = `SELECT ID AS id FROM information_schema.PROCESSLIST WHERE ID <> CONNECTION_ID() AND LEFT(INFO, ${mark.length}) = ?`;
  return new Promise((resolve, reject) => {
    connection.query<RowDataPacket[]>(sql, [mark], (error, rows) => {
      if (error) reject(error);
      else resolve(rows.map(({ id }) => Number(id)).filter(Number.isSafeInteger));
    });
  });
}

export async function runIfKnown(connection: Connection, sql: string): Promise<void> {
  try {
    await run(connection, sql);
  } catch (error) {
    if (!(error instanceof Error && 'errno' in error && error.errno === UNKNOWN_VARIABLE)) throw error;
  }
}

export function openMysql(stream: Duplex, { username, password }: DatabaseLogin): Promise<Connection> {
  return new Promise((resolve, reject) => {
    const connection = createConnection({
      stream,
      user: username,
      password,
      charset: 'utf8mb4',
      connectTimeout: CONNECT_TIMEOUT_MS,
      multipleStatements: false,
      // Up to the server this travels inside SSH. If the database is on yet another computer, only the last
      // part is open to someone inside that network, just as with the usual mysql command.
      allowPublicKeyRetrieval: true,
    });
    // Without a listener a lost connection would close the app. Waiting queries fail on their own.
    connection.on('error', () => undefined);
    connection.connect((error) => {
      if (error) {
        connection.destroy();
        reject(error);
      } else resolve(connection);
    });
  });
}

/** Stands in front of a query, so exactly this one can be found among all the others. */
export function createMark(): string {
  return `/* ssh-manager ${randomUUID()} */`;
}

export function stopMarked(mark: string): StopQuery {
  return async (stream, login) => {
    const connection = await openMysql(stream, login);
    try {
      // The number of a connection alone is not enough: after a restart it can belong to someone else.
      for (const id of await findQueries(connection, mark)) await run(connection, `KILL QUERY ${id}`);
    } finally {
      connection.destroy();
    }
  };
}

/** MySQL and MariaDB. */
class MysqlConnection implements DriverConnection {
  /** What was last set, so it is not sent again before every query. */
  private settings = '';
  private database: string | null = null;
  private readonly mark = createMark();

  constructor(private readonly connection: Connection) {}

  readonly stopQuery = stopMarked(this.mark);

  canRead(): boolean {
    return true;
  }

  async read(options: ReadOptions): Promise<boolean> {
    await this.prepare(options);
    // The second barrier: see assertReadOnly.
    await run(this.connection, 'START TRANSACTION READ ONLY');
    // Rows that were not asked for keep coming, so stopping early costs the connection.
    const isFinished = await this.stream(options);
    if (isFinished) await run(this.connection, 'ROLLBACK');
    return isFinished;
  }

  destroy(): void {
    this.connection.destroy();
  }

  private async prepare({ database, timeLimitSeconds, rowLimit }: ReadOptions): Promise<void> {
    if (database !== null && database !== this.database) {
      await run(this.connection, `USE ${quoteName('mysql', database)}`);
      this.database = database;
    }
    const settings = `${rowLimit ?? 'DEFAULT'} ${timeLimitSeconds}`;
    if (settings === this.settings) return;
    const milliseconds = timeLimitSeconds * MILLISECONDS_PER_SECOND;
    // Applies to queries without a LIMIT of their own.
    await run(this.connection, `SET SESSION sql_select_limit = ${rowLimit ?? 'DEFAULT'}`);
    // MySQL knows the first one, in milliseconds, and MariaDB the second. Very old servers have neither.
    await runIfKnown(this.connection, `SET SESSION max_execution_time = ${milliseconds}`);
    await runIfKnown(this.connection, `SET SESSION max_statement_time = ${timeLimitSeconds}`);
    this.settings = settings;
  }

  /** False when reading was stopped before the last row. */
  private async stream({ sql, hasWholeBytes = false, onColumns, onRow }: ReadOptions): Promise<boolean> {
    const query = this.connection.query({
      sql: `${this.mark} ${sql}`,
      rowsAsArray: true,
      typeCast: (field) => field.buffer(),
    });
    let columns: ReturnType<typeof toColumn>[] = [];
    query.on('fields', (fields: FieldPacket[] | undefined) => {
      columns = (fields ?? []).map(toColumn);
      onColumns(columns.map(({ name, isNumber }) => ({ name, isNumber })));
    });
    const rows: AsyncIterable<unknown> = query.stream();
    for await (const row of rows) {
      const values: unknown[] = Array.isArray(row) ? row : [];
      const canContinue = await onRow(
        values.map((value, index) =>
          toCell(value, { isBinary: columns[index]?.isBinary ?? false, isWhole: hasWholeBytes }),
        ),
      );
      if (!canContinue) return false;
    }
    return true;
  }
}

export async function connectToMysql({ stream, login, whenClosed }: ConnectTarget): Promise<DriverConnection> {
  // The driver itself would wait forever.
  return new MysqlConnection(await Promise.race([openMysql(stream, login), whenClosed]));
}
