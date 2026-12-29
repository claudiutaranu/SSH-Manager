import { AppError } from '../../../app-error.js';
import { WriteConnection, type WriteOptions } from './write-connection.js';

/** Every connection that is open for changing, so none of them outlives the login. */
export class Transactions {
  private readonly open = new Set<WriteConnection>();
  private readonly stopping = new Set<Promise<void>>();
  private readonly disposed = new AbortController();

  constructor(private readonly options: WriteOptions) {}

  async start(database: string | null): Promise<WriteConnection> {
    const connection = await WriteConnection.open(this.options, { database, whenAbandoned: this.disposed.signal });
    this.open.add(connection);
    if (this.disposed.signal.aborted) {
      await this.end(connection);
      throw new AppError('DATABASE_CLOSED', 'The connection is no longer needed');
    }
    return connection;
  }

  /** Undoes what was not committed. Never fails. Answers whether really everything was undone. */
  async end(connection: WriteConnection): Promise<boolean> {
    const { stopping, isWhole } = await connection.undo();
    this.open.delete(connection);
    this.stopping.add(stopping);
    void stopping.finally(() => this.stopping.delete(stopping));
    return isWhole;
  }

  async dispose(): Promise<void> {
    this.disposed.abort();
    await Promise.all([...this.open].map((connection) => this.end(connection)));
    await Promise.all(this.stopping);
  }
}
