import type { Duplex } from 'node:stream';

import type { DatabaseCell, DatabaseColumn } from '@shared/database.js';
import { AppError, type AppErrorCode } from '../../app-error.js';
import type { DatabaseLogin } from '../../vault/vault-schema.js';
import type { ReaderOptions } from '../database-reader.js';
import { stopQuery, type StopQuery } from '../unfinished-queries.js';
import { toDatabaseError } from '../database-errors.js';
import { assertReadOnly } from './read-only.js';

export const CONNECT_TIMEOUT_MS = 15_000;
export const MILLISECONDS_PER_SECOND = 1000;
/** Added to the time limit of the server before this side gives up. */
const GRACE_MS = 10_000;

export type ReadOptions = {
  sql: string;
  /** Null when it does not matter. */
  database: string | null;
  timeLimitSeconds: number;
  /** More rows than this are not needed. Servers that know it early can plan for it. */
  rowLimit?: number;
  hasWholeBytes?: boolean;
  onColumns: (columns: DatabaseColumn[]) => void;
  /** Answering false stops reading. */
  onRow: (cells: DatabaseCell[]) => boolean | Promise<boolean>;
};

/** One open connection of a certain kind of server. */
export type DriverConnection = {
  /** Reads inside a read-only transaction. False when the connection cannot be used again. */
  read: (options: ReadOptions) => Promise<boolean>;
  /** For the query that is being read: ends it on the server, in case nobody waits for it any more. */
  stopQuery: StopQuery;
  /** On some servers a connection belongs to one database for good. */
  canRead: (database: string | null) => boolean;
  destroy: () => void;
};
export type ConnectTarget = {
  stream: Duplex;
  login: DatabaseLogin;
  database: string | null;
  /** Fails once the stream is closed. */
  whenClosed: Promise<never>;
};
/** Fails when the stream closes early, but first with the reason, if the server gave one. */
export type Connect = (target: ConnectTarget) => Promise<DriverConnection>;

/** The drivers leave a query waiting forever when their stream closes, so this tells when that happens. */
type OpenConnection = { driver: DriverConnection; whenClosed: Promise<never>; close: () => void };
type ClientOptions = ReaderOptions & { connect: Connect };
/** These come from this side. The server itself may still be busy with the query. */
const GIVEN_UP = new Set<AppErrorCode>(['DATABASE_CLOSED', 'DATABASE_TOO_SLOW']);

/** Fails after a while. What was started is closed by the caller. */
export async function withTimeout<Value>(
  work: Promise<Value>,
  milliseconds: number,
  code: AppErrorCode,
): Promise<Value> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new AppError(code, `No answer within ${milliseconds} ms`));
    }, milliseconds);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** One connection to a database server, opened when needed. It can only read. */
export class DatabaseClient {
  private current: OpenConnection | null = null;
  private isDisposed = false;
  /** Ends the waiting for a server that has not let us in yet. */
  private stopOpening: () => void = () => undefined;
  private pending: Promise<unknown> = Promise.resolve();
  private stopping: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: ClientOptions) {}

  /** Queries wait for each other, because a transaction belongs to the whole connection. */
  read(options: ReadOptions): Promise<void> {
    const result = this.pending.then(() => this.readNow(options));
    this.pending = result.catch(() => undefined);
    return result;
  }

  /** For good: queries that are still waiting fail at once. Answers when the server knows about it too. */
  async dispose(): Promise<void> {
    this.isDisposed = true;
    this.stopOpening();
    this.close();
    await this.pending;
    await this.stopping;
  }

  private close(): void {
    this.current?.close();
    this.current = null;
  }

  private async readNow(options: ReadOptions): Promise<void> {
    assertReadOnly(options.sql);
    let isReusable = false;
    let driver: DriverConnection | null = null;
    try {
      if (this.current?.driver.canRead(options.database) === false) this.close();
      this.current ??= await this.openInTime(options.database);
      if (this.isDisposed) throw new AppError('DATABASE_CLOSED', 'The connection is no longer needed');
      ({ driver } = this.current);
      const reading = Promise.race([driver.read(options), this.current.whenClosed]);
      // Normally the server stops first. Old ones cannot, and a frozen one does not.
      const limit = options.timeLimitSeconds * MILLISECONDS_PER_SECOND + GRACE_MS;
      isReusable = await withTimeout(reading, limit, 'DATABASE_TOO_SLOW');
    } catch (error) {
      if (driver && error instanceof AppError && GIVEN_UP.has(error.code)) this.stopping = this.stop(driver.stopQuery);
      throw toDatabaseError(error);
    } finally {
      // The server may still be sending rows, or be in an unknown state. The next query starts clean.
      if (!isReusable) this.close();
    }
  }

  private async stop(stop: StopQuery): Promise<void> {
    const { openStream, login, onUnfinished } = this.options;
    if (!(await stopQuery(stop, openStream, login))) onUnfinished(stop);
  }

  private async openInTime(database: string | null): Promise<OpenConnection> {
    const giveUp = new AbortController();
    const opening = this.open(database, giveUp.signal);
    const whenDisposed = new Promise<never>((_resolve, reject) => {
      this.stopOpening = (): void => {
        reject(new AppError('DATABASE_CLOSED', 'The connection is no longer needed'));
      };
    });
    try {
      return await withTimeout(Promise.race([opening, whenDisposed]), CONNECT_TIMEOUT_MS, 'TUNNEL_FAILED');
    } catch (error) {
      // Not every driver closes the stream when it fails, or ever stops waiting for a silent server.
      giveUp.abort();
      opening.catch(() => undefined);
      throw error;
    }
  }

  private async open(database: string | null, whenAbandoned: AbortSignal): Promise<OpenConnection> {
    const { connect, openStream, login } = this.options;
    const stream = await openStream();
    whenAbandoned.addEventListener('abort', () => stream.destroy(), { once: true });
    if (whenAbandoned.aborted) stream.destroy();
    let fail: () => void = () => undefined;
    const whenClosed = new Promise<never>((_resolve, reject) => {
      fail = (): void => {
        reject(new AppError('DATABASE_CLOSED', 'The database closed the connection'));
      };
      // The database hanging up ends the stream; losing SSH closes it.
      stream.once('end', fail);
      stream.once('close', fail);
    });
    // Somebody always listens. Otherwise closing while nobody waits would close the app.
    whenClosed.catch(() => undefined);
    const driver = await connect({ stream, login, database, whenClosed });
    // Closing a tunnel takes a moment, and whoever waits for a query should not.
    const close = (): void => {
      fail();
      driver.destroy();
    };
    const opened: OpenConnection = { driver, whenClosed, close };
    // While nothing is running, a closed connection is only replaced by the next query.
    whenClosed.catch(() => {
      driver.destroy();
      if (this.current === opened) this.current = null;
    });
    return opened;
  }
}
