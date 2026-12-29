import type { Duplex } from 'node:stream';

import type { SqlEngine } from '@shared/database.js';
import { AppError } from '../../../app-error.js';
import type { ReaderOptions } from '../../database-reader.js';
import { toDatabaseError } from '../../database-errors.js';
import { stopQuery } from '../../unfinished-queries.js';
import { CONNECT_TIMEOUT_MS, withTimeout } from '../database-client.js';
import { openMysql } from '../mysql-driver.js';
import { openPostgres } from '../postgres-driver.js';
import { changeUnknown } from './change-errors.js';
import { MysqlSession } from './mysql-session.js';
import { PostgresSession } from './postgres-session.js';
import type { WriteSession } from './write-session.js';

const COMMIT_MS = 30_000;
const ROLLBACK_MS = 2000;

export type WriteOptions = ReaderOptions & { engine: SqlEngine };
/** Fails once the stream is closed. The drivers would wait forever. */
type Link = { stream: Duplex; whenClosed: Promise<never> };
type Opening = { database: string | null; whenAbandoned: AbortSignal };

async function openSession(
  { engine, login }: WriteOptions,
  stream: Duplex,
  database: string | null,
): Promise<WriteSession> {
  return engine === 'mysql'
    ? new MysqlSession(await openMysql(stream, login), database)
    : new PostgresSession(await openPostgres({ stream, login, database }));
}

/**
 * A connection for one transaction. Whatever happens, closing it leaves nothing behind: the server
 * undoes what was not committed as soon as the stream is gone.
 */
export class WriteConnection {
  private isClosed = false;
  private readonly running = new Set<symbol>();
  /** The server may still be busy with something that nobody waits for any more. */
  private isLeftBusy = false;

  private stopping: Promise<void> | null = null;

  private constructor(
    private readonly options: WriteOptions,
    private readonly link: Link,
    private readonly session: WriteSession,
  ) {
    link.whenClosed.catch(() => {
      this.isClosed = true;
    });
  }

  static async open(options: WriteOptions, { database, whenAbandoned }: Opening): Promise<WriteConnection> {
    const giveUp = new AbortController();
    const finished = new AbortController();
    const once = { once: true, signal: finished.signal };
    const isOver = AbortSignal.any([giveUp.signal, whenAbandoned]);
    const work = async (): Promise<WriteConnection> => {
      const stream = await options.openStream();
      isOver.addEventListener('abort', () => stream.destroy(), once);
      const whenClosed = new Promise<never>((_resolve, reject) => {
        const fail = (): void => {
          reject(new AppError('DATABASE_CLOSED', 'The database closed the connection'));
        };
        // The database hanging up ends the stream; losing SSH closes it.
        stream.once('end', fail);
        stream.once('close', fail);
      });
      // Somebody always listens. Otherwise closing while nobody waits would close the app.
      whenClosed.catch(() => undefined);
      stream.on('error', () => undefined);
      // The stream may also come after everyone stopped waiting for it.
      if (isOver.aborted) stream.destroy();
      const session = await Promise.race([openSession(options, stream, database), whenClosed]);
      return new WriteConnection(options, { stream, whenClosed }, session);
    };
    const whenDisposed = new Promise<never>((_resolve, reject) => {
      const fail = (): void => {
        reject(new AppError('DATABASE_CLOSED', 'The connection is no longer needed'));
      };
      whenAbandoned.addEventListener('abort', fail, once);
      if (whenAbandoned.aborted) fail();
    });
    whenDisposed.catch(() => undefined);
    try {
      return await withTimeout(Promise.race([work(), whenDisposed]), CONNECT_TIMEOUT_MS, 'TUNNEL_FAILED');
    } catch (error) {
      giveUp.abort();
      throw toDatabaseError(error);
    } finally {
      finished.abort();
    }
  }

  onClosed(tell: () => void): void {
    this.link.whenClosed.catch(tell);
  }

  /**
   * Work that is given up may go on by itself for a moment. So the connection is closed at once, and
   * nothing that it still wants to send can reach the server after a ROLLBACK, where it would stay.
   */
  async during<Value>(work: (session: WriteSession) => Promise<Value>, milliseconds: number): Promise<Value> {
    this.assertOpen();
    const id = Symbol('work');
    this.running.add(id);
    const working = work(this.session).finally(() => this.running.delete(id));
    try {
      return await withTimeout(Promise.race([working, this.link.whenClosed]), milliseconds, 'DATABASE_TOO_SLOW');
    } finally {
      if (this.running.has(id)) {
        this.isLeftBusy = true;
        this.close();
      }
    }
  }

  /** Fails with DATABASE_CHANGE_UNKNOWN when only the server knows how it ended. */
  async commit(): Promise<void> {
    await this.during((session) => session.assertStillOpen(), COMMIT_MS);
    // Nothing was sent yet, so there is no doubt.
    this.assertOpen();
    try {
      await this.during((session) => session.commit(), COMMIT_MS);
    } catch (error) {
      if (error instanceof AppError && error.code === 'DATABASE_CHANGE_REFUSED') throw error;
      throw this.session.isUndoneBy(error) ? error : changeUnknown(error);
    }
  }

  /**
   * Undoes everything and closes. Never fails, and never takes long. Answers with what still has to be
   * told to the server, and whether something is known to have stayed.
   */
  async undo(): Promise<{ stopping: Promise<void>; isWhole: boolean }> {
    let isWhole = true;
    const wasBusy = this.isLeftBusy || this.running.size > 0;
    if (!this.isClosed && !wasBusy) {
      // Closing alone is enough, but this way the rows are free again when the answer comes.
      isWhole = await this.during((session) => session.rollback(), ROLLBACK_MS).catch(() => true);
    }
    this.close();
    if (wasBusy) this.stopping ??= this.stopWork();
    return { stopping: this.stopping ?? Promise.resolve(), isWhole };
  }

  close(): void {
    this.isClosed = true;
    this.link.stream.destroy();
  }

  private assertOpen(): void {
    if (this.isClosed) throw new AppError('DATABASE_CLOSED', 'The database closed the connection');
  }

  /** A server notices that the connection is gone only after the command that is running. */
  private async stopWork(): Promise<void> {
    const { openStream, login, onUnfinished } = this.options;
    if (!(await stopQuery(this.session.stopQuery, openStream, login))) onUnfinished(this.session.stopQuery);
  }
}
