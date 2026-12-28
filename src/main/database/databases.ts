import { randomUUID } from 'node:crypto';

import type {
  DatabaseLoginInput,
  DatabaseLoginSummary,
  DatabaseOverview,
  DatabaseRef,
  DatabaseResult,
  DatabaseSchema,
  DatabaseTable,
  DocumentExport,
  DocumentPage,
  DocumentRequest,
  TablePage,
  TableRef,
  TableStructure,
} from '@shared/database.js';
import { AppError } from '../app-error.js';
import type { Prompts } from '../app/prompts.js';
import type { VaultChange } from '../inventory/hosts.js';
import type { SessionManager } from '../sessions/session-manager.js';
import type { DatabaseLogin } from '../vault/vault-schema.js';
import type { VaultService } from '../vault/vault-service.js';
import { EXPORT_SECONDS, type DatabaseReader, type ReaderOptions } from './database-reader.js';
import { stopQuery, type StopQuery } from './unfinished-queries.js';
import { MongoReader } from './mongo/mongo-reader.js';
import { SqlReader, type SqlQuery } from './sql/sql-reader.js';

type Dependencies = {
  vault: Pick<VaultService, 'read' | 'update'>;
  sessions: Pick<SessionManager, 'openTunnel' | 'hostIdOf'>;
  prompts: Pick<Prompts, 'chooseExportLocation'>;
};
/** MongoDB can know two users of one name, each in a database of its own. */
type Account = Pick<DatabaseLogin, 'engine' | 'hostname' | 'port' | 'username' | 'database'>;
type Query = SqlQuery & DatabaseRef;
type Connection = DatabaseRef & { reader: DatabaseReader };
/** Left behind on a server that could not be reached at that moment. */
type UnfinishedQuery = { hostId: string; account: Account; stop: StopQuery; since: number };
/** By then the server has stopped on its own. */
const FORGET_AFTER_MS = EXPORT_SECONDS * 1000;

function isSameAccount(left: Account, right: Account): boolean {
  return (['engine', 'hostname', 'port', 'username', 'database'] as const).every((part) => left[part] === right[part]);
}

/** The databases behind the open connections. Their traffic goes through SSH, so no extra port is needed. */
export class Databases {
  private connections: Connection[] = [];
  private unfinished: UnfinishedQuery[] = [];

  constructor(private readonly dependencies: Dependencies) {}

  logins(sessionId: string): DatabaseLoginSummary[] {
    return this.savedLogins(sessionId).map(({ id, engine, hostname, port, username, database }) => ({
      id,
      engine,
      hostname,
      port,
      username,
      database,
    }));
  }

  /** Saved only after it was used successfully once. Answers with its id. An account is never saved twice. */
  async saveLogin(sessionId: string, input: DatabaseLoginInput): Promise<string> {
    const { vault } = this.dependencies;
    const password = input.password === '' ? this.keepPassword(sessionId, input) : input.password;
    const same = this.savedLogins(sessionId).find((saved) => isSameAccount(saved, input));
    const login = { ...input, id: input.id ?? same?.id ?? randomUUID(), password };
    const reader = this.createReader(sessionId, login);
    try {
      await reader.check();
      await vault.update(
        this.changeLogins(sessionId, (logins) =>
          logins.some(({ id }) => id === login.id)
            ? logins.map((saved) => (saved.id === login.id ? login : saved))
            : [...logins, login],
        ),
      );
    } catch (error) {
      void reader.dispose();
      throw error;
    }
    void this.closeWhere(({ loginId }) => loginId === login.id);
    this.connections.push({ sessionId, loginId: login.id, reader });
    return login.id;
  }

  async forgetLogin({ sessionId, loginId }: DatabaseRef): Promise<void> {
    const change = this.changeLogins(sessionId, (logins) => logins.filter(({ id }) => id !== loginId));
    void this.closeWhere((connection) => connection.loginId === loginId);
    await this.dependencies.vault.update(change);
  }

  async overview(ref: DatabaseRef): Promise<DatabaseOverview> {
    return this.readerFor(ref).overview();
  }

  async tables(ref: DatabaseRef, database: string): Promise<DatabaseTable[]> {
    return this.readerFor(ref).tables(database);
  }

  async structure({ database, table, ...ref }: TableRef): Promise<TableStructure> {
    return this.readerFor(ref).structure({ database, table });
  }

  async schema(ref: DatabaseRef, database: string): Promise<DatabaseSchema> {
    return this.readerFor(ref).schema(database);
  }

  async rows({ sessionId, loginId, ...page }: TablePage): Promise<DatabaseResult> {
    return this.sqlReaderFor({ sessionId, loginId }).rows(page);
  }

  async query({ sessionId, loginId, ...query }: Query): Promise<DatabaseResult> {
    return this.sqlReaderFor({ sessionId, loginId }).query(query);
  }

  async documents({ sessionId, loginId, ...request }: DocumentRequest): Promise<DocumentPage> {
    return this.mongoReaderFor({ sessionId, loginId }).documents(request);
  }

  async exportTable({ sessionId, loginId, ...name }: TableRef): Promise<number | null> {
    const reader = this.sqlReaderFor({ sessionId, loginId });
    const path = await this.dependencies.prompts.chooseExportLocation(name.table.replaceAll('"', ''), 'csv');
    return path === null ? null : reader.exportCsv(reader.selectAll(name), path);
  }

  /** Null when the user chose no file. */
  async exportQuery({ sessionId, loginId, ...query }: Query): Promise<number | null> {
    const reader = this.sqlReaderFor({ sessionId, loginId });
    const path = await this.dependencies.prompts.chooseExportLocation('query', 'csv');
    return path === null ? null : reader.exportCsv(query, path);
  }

  async exportDocuments({ sessionId, loginId, ...request }: DocumentExport): Promise<number | null> {
    const reader = this.mongoReaderFor({ sessionId, loginId });
    const path = await this.dependencies.prompts.chooseExportLocation(request.table, 'jsonl');
    return path === null ? null : reader.exportDocuments(request, path);
  }

  /** Answers when the server was told to stop what is still running, so close SSH only after that. */
  async close(sessionId: string): Promise<void> {
    await this.closeWhere((connection) => connection.sessionId === sessionId);
  }

  async closeAll(): Promise<void> {
    await this.closeWhere(() => true);
  }

  /** When a connection was lost, its long queries can be stopped only through the next one. */
  async stopUnfinished(sessionId: string): Promise<void> {
    const { sessions } = this.dependencies;
    const hostId = sessions.hostIdOf(sessionId);
    const logins = this.savedLogins(sessionId);
    const recent = this.unfinished.filter(({ since }) => Date.now() - since < FORGET_AFTER_MS);
    const mine = recent.filter((query) => query.hostId === hostId);
    this.unfinished = recent.filter((query) => query.hostId !== hostId);
    for (const { account, stop } of mine) {
      // The password is taken from the vault, and only for the server and account it belongs to.
      const saved = logins.find((login) => isSameAccount(login, account));
      if (!saved) continue;
      const { hostname, port } = account;
      await stopQuery(stop, () => sessions.openTunnel(sessionId, { hostname, port }), saved);
    }
  }

  private async closeWhere(isMeant: (connection: Connection) => boolean): Promise<void> {
    const closing = this.connections.filter(isMeant);
    this.connections = this.connections.filter((connection) => !closing.includes(connection));
    await Promise.all(closing.map(({ reader }) => reader.dispose()));
  }

  private readerFor({ sessionId, loginId }: DatabaseRef): DatabaseReader {
    const existing = this.connections.find((item) => item.sessionId === sessionId && item.loginId === loginId);
    if (existing) return existing.reader;
    const login = this.savedLogins(sessionId).find(({ id }) => id === loginId);
    if (!login) throw new AppError('DATABASE_NO_LOGIN', 'This database login is no longer saved for this host');
    const reader = this.createReader(sessionId, login);
    this.connections.push({ sessionId, loginId, reader });
    return reader;
  }

  private sqlReaderFor(ref: DatabaseRef): SqlReader {
    const reader = this.readerFor(ref);
    if (reader instanceof SqlReader) return reader;
    throw new AppError('DATABASE_FAILED', 'This database does not understand SQL');
  }

  private mongoReaderFor(ref: DatabaseRef): MongoReader {
    const reader = this.readerFor(ref);
    if (reader instanceof MongoReader) return reader;
    throw new AppError('DATABASE_FAILED', 'This database has tables instead of documents');
  }

  private createReader(sessionId: string, login: DatabaseLogin): DatabaseReader {
    const { engine, hostname, port, username, database } = login;
    const hostId = this.dependencies.sessions.hostIdOf(sessionId);
    const options: ReaderOptions = {
      login,
      onUnfinished: (stop) => {
        this.unfinished.push({
          hostId,
          account: { engine, hostname, port, username, database },
          stop,
          since: Date.now(),
        });
      },
      openStream: () => this.dependencies.sessions.openTunnel(sessionId, { hostname, port }),
    };
    return engine === 'mongodb' ? new MongoReader(options) : new SqlReader(engine, options);
  }

  /** Never sent to another server than the one it was typed for. */
  private keepPassword(sessionId: string, { id, engine, hostname, port }: DatabaseLoginInput): string {
    const saved = this.savedLogins(sessionId).find((login) => login.id === id);
    if (!saved) return '';
    if (saved.engine !== engine || saved.hostname !== hostname || saved.port !== port) {
      throw new AppError('PASSWORD_REQUIRED', 'The address changed, so the password is needed again');
    }
    return saved.password;
  }

  private savedLogins(sessionId: string): DatabaseLogin[] {
    const { vault, sessions } = this.dependencies;
    const hostId = sessions.hostIdOf(sessionId);
    return vault.read().hosts.find(({ id }) => id === hostId)?.databases ?? [];
  }

  private changeLogins(sessionId: string, change: (logins: DatabaseLogin[]) => DatabaseLogin[]): VaultChange {
    const hostId = this.dependencies.sessions.hostIdOf(sessionId);
    return (data) => ({
      ...data,
      hosts: data.hosts.map((host) => (host.id === hostId ? { ...host, databases: change(host.databases) } : host)),
    });
  }
}
