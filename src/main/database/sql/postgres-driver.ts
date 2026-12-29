import { once } from 'node:events';
import type { Duplex } from 'node:stream';

import pg from 'pg';
import Cursor from 'pg-cursor';
import { z } from 'zod';

import type { DatabaseCell } from '@shared/database.js';
import {
  MILLISECONDS_PER_SECOND,
  type ConnectTarget,
  type DriverConnection,
  type ReadOptions,
} from './database-client.js';
import type { StopQuery } from '../unfinished-queries.js';
import { toHexCell } from './hex-cell.js';

const DEFAULT_DATABASE = 'postgres';
const FIRST_READ_ROWS = 10;
const MAX_READ_ROWS = 500;
const READ_STEP = 5;
/** Rows can hold whole files. As long as a read stays below this, the next one asks for more of them. */
const SMALL_READ_LENGTH = 200_000;
const LARGE_READ_LENGTH = 5_000_000;
const BYTES_TYPE = 17;
/** The numbers that PostgreSQL gives to its types: int8, int2, int4, float4, float8, numeric. */
const NUMBER_TYPES = new Set([20, 21, 23, 700, 701, 1700]);

/** Lets the server stop a long query soon after this side is gone. Versions before 14 do not know it. */
export const STOP_WHEN_LEFT = `SELECT set_config(name, '5s', true) FROM pg_settings WHERE name = 'client_connection_check_interval'`;

/** Known to the driver, but not described by its types. */
const keySchema = z.object({ processID: z.int(), secretKey: z.int() });
const CANCEL_CODE = 80_877_102;
const CANCEL_MESSAGE_BYTES = 16;

type Field = pg.FieldDef;
type Batch = { rows: unknown[][]; fields: Field[] };

/** The driver expects to open the connection itself. This one is open already. */
function toSocket(stream: Duplex): Duplex {
  return Object.assign(stream, {
    setNoDelay: () => stream,
    connect: () => {
      queueMicrotask(() => stream.emit('connect'));
    },
  });
}

function nextReadRows(count: number, { rows }: Batch): number {
  const length = rows.flat().reduce<number>((sum, value) => sum + (typeof value === 'string' ? value.length : 0), 0);
  if (length < SMALL_READ_LENGTH) return Math.min(count * READ_STEP, MAX_READ_ROWS);
  return length > LARGE_READ_LENGTH ? Math.max(Math.floor(count / READ_STEP), 1) : count;
}

function readBatch(cursor: Cursor<unknown[]>, count: number): Promise<Batch> {
  return new Promise((resolve, reject) => {
    cursor.read(count, (error: Error | undefined, rows, result?: Pick<pg.QueryResult, 'fields'>) => {
      if (error) reject(error);
      // After the last row the driver says nothing about the columns.
      else resolve({ rows, fields: result?.fields ?? [] });
    });
  });
}

export function toCell(value: unknown, field: Field | undefined, isWhole: boolean): DatabaseCell {
  if (typeof value !== 'string') return null;
  // Bytes arrive as "\x00ff".
  return field?.dataTypeID === BYTES_TYPE ? toHexCell(value.slice(2), isWhole) : value;
}

/** PostgreSQL gives every connection a secret of its own for this, so it cannot reach another one. */
export function stopOn(client: pg.Client): StopQuery {
  return async (stream) => {
    const { processID, secretKey } = keySchema.parse(client);
    const message = Buffer.alloc(CANCEL_MESSAGE_BYTES);
    for (const [index, value] of [CANCEL_MESSAGE_BYTES, CANCEL_CODE, processID, secretKey].entries()) {
      message.writeInt32BE(value, index * Int32Array.BYTES_PER_ELEMENT);
    }
    stream.resume();
    stream.write(message);
    // The server answers by closing the connection.
    await once(stream, 'end');
  };
}

class PostgresConnection implements DriverConnection {
  constructor(
    private readonly client: pg.Client,
    private readonly stream: Duplex,
    private readonly database: string,
  ) {}

  readonly stopQuery: StopQuery = (stream, login) => stopOn(this.client)(stream, login);

  canRead(database: string | null): boolean {
    return database === null || database === this.database;
  }

  async read({ sql, timeLimitSeconds, hasWholeBytes = false, onColumns, onRow }: ReadOptions): Promise<boolean> {
    const milliseconds = timeLimitSeconds * MILLISECONDS_PER_SECOND;
    // The second barrier: see assertReadOnly.
    await this.client.query(
      `START TRANSACTION READ ONLY; SET LOCAL statement_timeout = ${milliseconds}; SET LOCAL bytea_output = 'hex'; ${STOP_WHEN_LEFT}`,
    );
    // A cursor sends the text as one single command, so "SELECT 1; COMMIT; DROP …" is refused by the server.
    const cursor = this.client.query(new Cursor<unknown[]>(sql, [], { rowMode: 'array' }));
    let count = FIRST_READ_ROWS;
    let batch = await readBatch(cursor, count);
    const { fields } = batch;
    onColumns(fields.map(({ name, dataTypeID }) => ({ name, isNumber: NUMBER_TYPES.has(dataTypeID) })));
    let canContinue = true;
    while (canContinue && batch.rows.length > 0) {
      for (const row of batch.rows) {
        canContinue = await onRow(row.map((value, index) => toCell(value, fields[index], hasWholeBytes)));
        if (!canContinue) break;
      }
      if (canContinue) {
        count = nextReadRows(count, batch);
        batch = await readBatch(cursor, count);
      }
    }
    await cursor.close();
    await this.client.query('ROLLBACK');
    return true;
  }

  destroy(): void {
    this.stream.destroy();
  }
}

type PostgresTarget = Omit<ConnectTarget, 'whenClosed'>;

function databaseOf({ database, login }: PostgresTarget): string {
  return database ?? (login.database === '' ? DEFAULT_DATABASE : login.database);
}

export async function openPostgres(target: PostgresTarget): Promise<pg.Client> {
  const { stream, login } = target;
  const client = new pg.Client({
    stream: () => toSocket(stream),
    user: login.username,
    // As a function, because the driver would replace an empty text with a password saved on this computer.
    password: () => login.password,
    database: databaseOf(target),
    ssl: false,
    // Values are shown exactly as the server writes them, so no date or large number is changed on the way.
    types: { getTypeParser: () => (value: string | Buffer) => value },
  });
  // Without a listener a lost connection would close the app. Waiting queries fail on their own.
  client.on('error', () => undefined);
  await client.connect();
  return client;
}

export async function connectToPostgres(target: ConnectTarget): Promise<DriverConnection> {
  return new PostgresConnection(await openPostgres(target), target.stream, databaseOf(target));
}
