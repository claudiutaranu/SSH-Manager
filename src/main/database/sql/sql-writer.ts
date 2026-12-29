import type { SqlEngine, TableName } from '@shared/database.js';
import {
  PENDING_CHANGE_SECONDS,
  type EditableTable,
  type PendingChange,
  type RowChange,
} from '@shared/database-changes.js';
import type { ReaderOptions } from '../database-reader.js';
import type { SqlWriter } from '../database-writer.js';
import { DatabaseClient, MILLISECONDS_PER_SECOND } from './database-client.js';
import type { Ask } from './dialect.js';
import { ENGINES } from './engines.js';
import { createAsk, toReadRows } from './writing/ask-server.js';
import { notWhollyUndone, toChangeError } from './writing/change-errors.js';
import { checkRequest } from './writing/check-request.js';
import { inspectChange, type InspectedChange } from './writing/inspect-change.js';
import { readMysqlTable } from './writing/mysql-editable-table.js';
import { readMysqlQuoting } from './writing/mysql-session.js';
import { assertTablesCanUndo } from './writing/mysql-undo-check.js';
import { PendingChangeKeeper, type ChangeLimits } from './writing/pending-change.js';
import { readPostgresTable } from './writing/postgres-editable-table.js';
import { readPostgresQuoting } from './writing/postgres-session.js';
import { previewChange } from './writing/row-commands.js';
import { saveRows } from './writing/save-rows.js';
import type { Quoting } from './writing/sql-tokens.js';
import { Transactions } from './writing/transactions.js';
import { STATEMENT_SECONDS, type Target } from './writing/write-session.js';

type Query = { database: string | null; sql: string };

const SAVE_MS = 120_000;
const LIMITS: ChangeLimits = {
  statementMilliseconds: STATEMENT_SECONDS * MILLISECONDS_PER_SECOND,
  pendingMilliseconds: PENDING_CHANGE_SECONDS * MILLISECONDS_PER_SECOND,
};

/** Changes MySQL, MariaDB and PostgreSQL. What it needs to know first, it reads as a reader would. */
class RowWriter implements SqlWriter {
  private readonly client: DatabaseClient;
  private readonly transactions: Transactions;
  private readonly pending: PendingChangeKeeper;

  constructor(
    private readonly engine: SqlEngine,
    options: ReaderOptions,
    limits: ChangeLimits,
  ) {
    this.client = new DatabaseClient({ ...options, connect: ENGINES[engine].connect });
    this.transactions = new Transactions({ ...options, engine });
    this.pending = new PendingChangeKeeper(this.transactions, limits);
  }

  editableTable(name: TableName): Promise<EditableTable> {
    const ask = createAsk(this.client, name.database);
    return this.engine === 'mysql' ? readMysqlTable(ask, name) : readPostgresTable(ask, name);
  }

  async previewChanges(name: TableName, changes: readonly RowChange[]): Promise<string[]> {
    const target = await this.check(name, changes);
    const quoting = await this.quoting(createAsk(this.client, name.database));
    return changes.map((change) => previewChange(quoting, target, change));
  }

  async saveChanges(name: TableName, changes: readonly RowChange[]): Promise<void> {
    const target = await this.check(name, changes);
    const connection = await this.transactions.start(name.database);
    try {
      await connection.during(async (session) => {
        await session.begin();
        await saveRows(session, target, changes);
      }, SAVE_MS);
      await connection.commit();
    } catch (error) {
      const isWhole = await this.transactions.end(connection);
      throw isWhole ? toChangeError(error) : notWhollyUndone(toChangeError(error));
    }
    await this.transactions.end(connection);
  }

  async assertCanUndo(query: Query): Promise<{ changesEveryRow: boolean }> {
    const { changesEveryRow } = await this.inspect(query);
    return { changesEveryRow };
  }

  async runChange({ database, sql }: Query): Promise<PendingChange> {
    await this.inspect({ database, sql });
    return this.pending.run({ database, inspect: (quoting) => inspectChange(sql, quoting) });
  }

  finishChange(changeId: string, isKept: boolean): Promise<void> {
    return this.pending.finish(changeId, isKept);
  }

  async dispose(): Promise<void> {
    this.pending.dispose();
    await Promise.all([this.transactions.dispose(), this.client.dispose()]);
  }

  private async check(name: TableName, changes: readonly RowChange[]): Promise<Target> {
    return checkRequest(this.engine, { name, changes }, await this.editableTable(name));
  }

  private async inspect({ database, sql }: Query): Promise<InspectedChange> {
    const ask = createAsk(this.client, database);
    const inspected = inspectChange(sql, await this.quoting(ask));
    if (this.engine === 'mysql') await assertTablesCanUndo(toReadRows(ask), database, inspected.sql);
    return inspected;
  }

  private async quoting(ask: Ask): Promise<Quoting> {
    const isMysql = this.engine === 'mysql';
    const question = isMysql ? 'SELECT @@SESSION.sql_mode' : 'SHOW standard_conforming_strings';
    const [[setting] = []] = await toReadRows(ask)(question);
    return isMysql ? readMysqlQuoting(setting ?? '') : readPostgresQuoting(setting ?? '');
  }
}

export function createSqlWriter(engine: SqlEngine, options: ReaderOptions, limits: ChangeLimits = LIMITS): SqlWriter {
  return new RowWriter(engine, options, limits);
}
