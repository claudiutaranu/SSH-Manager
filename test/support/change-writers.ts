import { expect, onTestFinished } from 'vitest';

import type { SqlWriter } from '@main/database/database-writer.js';
import { createSqlWriter } from '@main/database/sql/sql-writer.js';
import type { DatabaseLoginInput } from '@shared/database.js';
import type { RowValues } from '@shared/database-changes.js';
import { openDatabases, type DatabaseSandbox } from './database-sandbox.js';
import { loginDirectly, type DirectLogin } from './direct-login.js';

type Limits = { statementMilliseconds: number; pendingMilliseconds: number };

export const code = (name: string): unknown => expect.objectContaining({ code: name });
export const REFUSED = code('DATABASE_CHANGE_REFUSED');
export const CHANGED = code('DATABASE_ROW_CHANGED');
export const EXPIRED = code('DATABASE_CHANGE_EXPIRED');

/** The writer of the app, through a real SSH server. */
export async function openWriter(login: DatabaseLoginInput): Promise<DatabaseSandbox & { writer: SqlWriter }> {
  const sandbox = await openDatabases(login);
  return { ...sandbox, writer: sandbox.databases.sqlWriterFor(sandbox.ref) };
}

/** The same without SSH, for cutting it off and for shorter limits. */
export function openWriterDirectly(login: DatabaseLoginInput, limits?: Limits): DirectLogin & { writer: SqlWriter } {
  const direct = loginDirectly(login);
  if (login.engine === 'mongodb') throw new Error('Not for MongoDB');
  const writer = createSqlWriter(login.engine, direct.options, limits);
  onTestFinished(() => writer.dispose());
  return { ...direct, writer };
}

/** What the app shows of one row. */
export async function showRow({ databases, ref }: DatabaseSandbox, database: string, sql: string): Promise<RowValues> {
  const { columns, rows } = await databases.query({ ...ref, database, sql });
  return Object.fromEntries(columns.map((column, index) => [column.name, rows[0]?.[index] ?? null]));
}
