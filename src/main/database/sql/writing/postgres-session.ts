import pg from 'pg';

import type { DatabaseCell } from '@shared/database.js';
import type { RowValues } from '@shared/database-changes.js';
import { quoteName, toSqlName } from '@shared/sql-names.js';
import type { StopQuery } from '../../unfinished-queries.js';
import { MILLISECONDS_PER_SECOND } from '../database-client.js';
import { idOf } from '../postgres-dialect.js';
import { STOP_WHEN_LEFT, stopOn, toCell } from '../postgres-driver.js';
import { holdsBytes, toBytes } from './byte-keys.js';
import { changeRefused } from './change-errors.js';
import { RowCommands, whereKey, type ValueWriter } from './row-commands.js';
import type { Quoting } from './sql-tokens.js';
import {
  columnOf,
  IDLE_SECONDS,
  LOCK_WAIT_SECONDS,
  STATEMENT_SECONDS,
  type RowOutcome,
  type Target,
  type WriteSession,
} from './write-session.js';

type Parameter = string | Buffer | null;
/** The type without its length or precision, and whether equal values can be written in different ways. */
type PlainType = { name: string; hasManyNotations: boolean };

const SHOWN_LENGTH = 200;
/** Versions before 9.6 do not know it. */
const END_WHEN_IDLE = `SELECT set_config(name, '${IDLE_SECONDS}s', true) FROM pg_settings WHERE name = 'idle_in_transaction_session_timeout'`;
/** The connection or the server itself was lost, so the outcome is open. */
const LOST = /^(?:57P|08|58|XX|40003)/;

/** Follows domains down to what they are made of. numeric is 1700 and character(n) is 1042. */
function plainTypesOf(table: string): string {
  return `
    WITH RECURSIVE types AS (
      SELECT a.attname, a.atttypid AS id FROM pg_attribute a
      WHERE a.attrelid = ${table} AND a.attnum > 0 AND NOT a.attisdropped
      UNION ALL
      SELECT types.attname, t.typbasetype FROM types JOIN pg_type t ON t.oid = types.id WHERE t.typtype = 'd'
    )
    SELECT types.attname, format_type(t.oid, -1), t.oid IN (1700, 1042) OR (t.typcategory = 'A' AND t.typelem IN (1700, 1042))
    FROM types JOIN pg_type t ON t.oid = types.id WHERE t.typtype <> 'd'`;
}

class Parameters {
  readonly values: Parameter[] = [];

  add(value: Parameter): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }

  /** The server gives every parameter the type of its column, so a number is never compared as a text. */
  writerFor(target: Target): ValueWriter {
    return {
      store: (value) => this.add(value),
      match: (value, column) =>
        this.add(value !== null && holdsBytes('postgresql', columnOf(target, column).type) ? toBytes(value) : value),
    };
  }
}

export class PostgresSession implements WriteSession {
  private readonly plainTypes = new Map<string, Map<string, PlainType>>();

  constructor(private readonly client: pg.Client) {}

  readonly stopQuery: StopQuery = (stream, login) => stopOn(this.client)(stream, login);

  async begin(): Promise<void> {
    await this.client.query(`
      START TRANSACTION READ WRITE;
      SET LOCAL statement_timeout = ${STATEMENT_SECONDS * MILLISECONDS_PER_SECOND};
      SET LOCAL lock_timeout = ${LOCK_WAIT_SECONDS * MILLISECONDS_PER_SECOND};
      SET LOCAL bytea_output = 'hex'; ${END_WHEN_IDLE}; ${STOP_WHEN_LEFT}`);
  }

  async quoting(): Promise<Quoting> {
    const { rows } = await this.query('SHOW standard_conforming_strings');
    return readPostgresQuoting(rows[0]?.[0] ?? '');
  }

  async lockRows(target: Target, key: RowValues, columns: readonly string[]): Promise<DatabaseCell[][]> {
    const parameters = new Parameters();
    const names = columns.map((column) => quoteName('postgresql', column)).join(', ');
    const where = whereKey('postgresql', key, parameters.writerFor(target));
    const table = toSqlName('postgresql', target.name);
    const { rows } = await this.query(`SELECT ${names} FROM ${table} ${where} FOR UPDATE`, parameters.values);
    return rows;
  }

  update(target: Target, key: RowValues, after: RowValues): Promise<RowOutcome> {
    return this.store(target, after, (commands) => commands.update(key, after));
  }

  insert(target: Target, values: RowValues): Promise<RowOutcome> {
    return this.store(target, values, (commands) => commands.insert(values));
  }

  async remove(target: Target, key: RowValues): Promise<RowOutcome> {
    const parameters = new Parameters();
    const sql = new RowCommands('postgresql', target, parameters.writerFor(target)).remove(key);
    const { count } = await this.query(sql, parameters.values);
    return { affectedRows: count, altered: null };
  }

  async run(sql: string): Promise<number> {
    // Sent as one single command, so the server refuses a second one.
    const command = { text: sql, rowMode: 'array' as const, queryMode: 'extended' };
    const { rowCount } = await this.client.query(command);
    return rowCount ?? 0;
  }

  /** PostgreSQL never does that without an error, and a failed transaction cannot be committed. */
  assertStillOpen(): Promise<void> {
    return Promise.resolve();
  }

  async commit(): Promise<void> {
    const { command } = await this.client.query('COMMIT');
    if (command !== 'COMMIT') throw changeRefused('The database ended the transaction on its own.');
  }

  isUndoneBy(commitError: unknown): boolean {
    return commitError instanceof pg.DatabaseError && commitError.code !== undefined && !LOST.test(commitError.code);
  }

  async rollback(): Promise<boolean> {
    await this.client.query('ROLLBACK');
    return true;
  }

  /** Even PostgreSQL rounds a numeric(10,2) without an error, so what it stored is compared with what was typed. */
  private async store(
    target: Target,
    values: RowValues,
    write: (commands: RowCommands) => string,
  ): Promise<RowOutcome> {
    const plainTypes = await this.plainTypesOf(target);
    const parameters = new Parameters();
    const sql = write(new RowCommands('postgresql', target, parameters.writerFor(target)));
    const names = Object.keys(values);
    const checks = names.flatMap((column) => {
      const name = quoteName('postgresql', column);
      const shown = `left(${name}::text, ${SHOWN_LENGTH})`;
      const value = values[column] ?? null;
      const { name: type, hasManyNotations } = plainTypes.get(column) ?? { name: 'text', hasManyNotations: false };
      if (value === null) return [`${name} IS NULL`, shown];
      const typed = `${parameters.add(value)}::text::${type}`;
      const isSame = hasManyNotations
        ? `${name}::${type} IS NOT DISTINCT FROM ${typed}`
        : `${name}::text COLLATE "C" IS NOT DISTINCT FROM (${typed})::text COLLATE "C"`;
      return [isSame, shown];
    });
    const returned = ['true', ...checks].join(', ');
    const { rows } = await this.query(`${sql} RETURNING ${returned}`, parameters.values);
    const [, ...answers] = rows[0] ?? [];
    const index = names.findIndex((_, position) => answers[position * 2] === 'f');
    const column = names[index];
    const altered =
      column === undefined ? null : { column, typed: values[column] ?? null, stored: answers[index * 2 + 1] ?? null };
    return { affectedRows: rows.length, altered };
  }

  private async plainTypesOf(target: Target): Promise<Map<string, PlainType>> {
    const table = idOf(target.name);
    const known = this.plainTypes.get(table);
    if (known) return known;
    const { rows } = await this.query(plainTypesOf(table));
    const types = new Map(
      rows.map(([column, name, isMany]) => [column ?? '', { name: name ?? 'text', hasManyNotations: isMany === 't' }]),
    );
    this.plainTypes.set(table, types);
    return types;
  }

  private async query(text: string, values: Parameter[] = []): Promise<{ rows: DatabaseCell[][]; count: number }> {
    const { rows, fields, rowCount } = await this.client.query<unknown[]>({ text, values, rowMode: 'array' });
    return {
      rows: rows.map((row) => row.map((value, index) => toCell(value, fields[index], false))),
      count: rowCount ?? 0,
    };
  }
}

export function readPostgresQuoting(standardConformingStrings: string): Quoting {
  return { engine: 'postgresql', hasBackslashEscapes: standardConformingStrings === 'off', hasAnsiQuotes: true };
}
