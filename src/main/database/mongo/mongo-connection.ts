import { MongoClient, MongoNetworkError } from 'mongodb';

import { AppError } from '../../app-error.js';
import type { ReaderOptions } from '../database-reader.js';
import { toMongoError } from './mongo-errors.js';
import { openSocketRelay } from './socket-relay.js';

const CONNECT_TIMEOUT_MS = 15_000;
const HEARTBEAT_MS = 60_000;
const MAX_CONNECTIONS = 3;
const DEFAULT_AUTH_DATABASE = 'admin';

type OpenConnection = { client: MongoClient; whenClosed: Promise<never>; close: () => void };

/** Reaches a MongoDB server, and connects again when needed. */
export class MongoConnection {
  private current: Promise<OpenConnection> | null = null;
  private isDisposed = false;

  /** A server that says nothing for longer than the silence is taken for lost. */
  constructor(
    private readonly options: ReaderOptions,
    private readonly maxSilenceMs: number,
  ) {}

  async run<Result>(work: (client: MongoClient) => Promise<Result>): Promise<Result> {
    if (this.isDisposed) throw new AppError('DATABASE_CLOSED', 'The connection is no longer needed');
    const opening = this.current ?? this.open();
    this.current = opening;
    try {
      const { client, whenClosed } = await opening;
      return await Promise.race([work(client), whenClosed]);
    } catch (error) {
      if (error instanceof MongoNetworkError || (await this.isBroken(opening))) this.drop(opening);
      throw toMongoError(error);
    }
  }

  /** For good: whatever is still waiting fails instead of connecting again. */
  dispose(): void {
    this.isDisposed = true;
    if (this.current) this.drop(this.current);
  }

  /** The next question starts with a new connection. */
  private drop(opening: Promise<OpenConnection>): void {
    if (this.current === opening) this.current = null;
    opening.then(
      ({ close }) => {
        close();
      },
      () => undefined,
    );
  }

  /** Never opened, or closed since. */
  private async isBroken(opening: Promise<OpenConnection>): Promise<boolean> {
    try {
      const { whenClosed } = await opening;
      await Promise.race([whenClosed, Promise.resolve()]);
      return false;
    } catch {
      return true;
    }
  }

  private async open(): Promise<OpenConnection> {
    const { username, password, database } = this.options.login;
    const relay = await openSocketRelay(this.options.openStream);
    const client = new MongoClient(`mongodb://${encodeURIComponent(relay.path)}`, {
      // The other members of a replica set have addresses that this computer cannot reach.
      directConnection: true,
      appName: 'SSH Manager',
      maxPoolSize: MAX_CONNECTIONS,
      serverSelectionTimeoutMS: CONNECT_TIMEOUT_MS,
      connectTimeoutMS: CONNECT_TIMEOUT_MS,
      socketTimeoutMS: this.maxSilenceMs,
      heartbeatFrequencyMS: HEARTBEAT_MS,
      // Values are shown exactly as they are stored, so no large number or date is changed on the way.
      promoteLongs: false,
      bsonRegExp: true,
      enableUtf8Validation: false,
      ...(username !== '' && {
        auth: { username, password },
        authSource: database === '' ? DEFAULT_AUTH_DATABASE : database,
      }),
    });
    let fail: () => void = () => undefined;
    const whenDisposed = new Promise<never>((_resolve, reject) => {
      fail = (): void => {
        reject(new AppError('DATABASE_CLOSED', 'The database connection was closed'));
      };
    });
    const whenClosed = Promise.race([whenDisposed, relay.whenFailed]);
    whenClosed.catch(() => undefined);
    const close = (): void => {
      fail();
      relay.close();
      client.close(true).catch(() => undefined);
    };
    try {
      await Promise.race([client.connect(), relay.whenFailed]);
    } catch (error) {
      close();
      throw error;
    }
    return { client, whenClosed, close };
  }
}
