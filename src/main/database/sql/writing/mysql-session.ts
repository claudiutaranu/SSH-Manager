import type { Connection, FieldPacket, ResultSetHeader } from 'mysql2';

import type { DatabaseCell } from '@shared/database.js';
import type { RowValues } from '@shared/database-changes.js';
import { quoteName, toSqlName } from '@shared/sql-names.js';
import { toCell, toColumn } from '../mysql-cells.js';
import { createMark, run, runIfKnown, stopMarked } from '../mysql-driver.js';
import { toBytes } from './byte-keys.js';
import { changeRefused } from './change-errors.js';
import { mysqlKindOf } from './mysql-column-kind.js';
import { isStoredAsTyped } from './mysql-stored-value.js';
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

const SAVEPOINT = 'ssh_manager';
const NO_SUCH_SAVEPOINT = 1305;
const NOT_WHOLLY_UNDONE = '1196';
/** A deadlock in a cluster, and a plugin that asks for a rollback. Other failures leave a doubt. */
const UNDONE_BY_COMMIT = new Set<unknown>([1213, 3101]);
/** By how many seconds clocks are turned back. */
const CLOCK_SHIFTS = [-3600, -1800, 1800, 3600];

function errorNumber(error: unknown): unknown {
  return error instanceof Error && 'errno' in error ? error.errno : undefined;
}

export function readMysqlQuoting(sqlMode: string): Quoting {
  const modes = new Set(sqlMode.toUpperCase().split(','));
  return {
    engine: 'mysql',
    hasBackslashEscapes: !modes.has('NO_BACKSLASH_ESCAPES'),
    hasAnsiQuotes: modes.has('ANSI_QUOTES'),
  };
}

/** Only digits and letters from a to f, so no value can end it early, whatever the server makes of quotes. */
export function toHexLiteral(value: string | Buffer | null): string {
  if (value === null) return 'NULL';
  return typeof value === 'string'
    ? `_utf8mb4 X'${Buffer.from(value).toString('hex')}'`
    : `X'${value.toString('hex')}'`;
}

/** Without this a server may compare a number with a text, as two rounded numbers: "9007199254740993" finds …992. */
function castKey(type: string, value: string): string {
  switch (mysqlKindOf(type)) {
    case 'integer':
      return `CAST(${value} AS ${/unsigned|year/i.test(type) ? 'UNSIGNED' : 'SIGNED'})`;
    case 'decimal':
      return `CAST(${value} AS ${/^decimal(?:\(\d+(?:,\d+)?\))?/i.exec(type)?.[0] ?? 'DECIMAL(65,30)'})`;
    case 'double':
      return `(${value} + 0e0)`;
    case 'date':
      return `CAST(${value} AS DATE)`;
    case 'time':
      return `CAST(${value} AS TIME(6))`;
    case 'datetime':
    case 'timestamp':
      return `CAST(${value} AS DATETIME(6))`;
    default:
      return value;
  }
}

/**
 * Reading and changing find a row by the very same text, so it is the same row. Parameters would not
 * do: the server guesses their type, and then does not find 18446744073709551615.
 */
function keyWriterFor(target: Target): Pick<ValueWriter, 'match'> {
  return {
    match: (value, column) => {
      const { type } = columnOf(target, column);
      const isBytes = value !== null && mysqlKindOf(type) === 'bytes';
      return castKey(type, toHexLiteral(isBytes ? toBytes(value) : value));
    },
  };
}

export class MysqlSession implements WriteSession {
  private readonly mark = createMark();
  readonly stopQuery = stopMarked(this.mark);

  constructor(
    private readonly connection: Connection,
    private readonly database: string | null,
  ) {}

  async begin(): Promise<void> {
    const { connection, database } = this;
    if (database !== null) await run(connection, `USE ${quoteName('mysql', database)}`);
    // Otherwise a value that does not fit would be cut, with nothing but a warning.
    await run(connection, `SET SESSION sql_mode = CONCAT(@@SESSION.sql_mode, ',STRICT_ALL_TABLES')`);
    await run(connection, `SET SESSION lock_wait_timeout = ${LOCK_WAIT_SECONDS}`);
    await run(connection, `SET SESSION wait_timeout = ${IDLE_SECONDS}`);
    await runIfKnown(connection, `SET SESSION innodb_lock_wait_timeout = ${LOCK_WAIT_SECONDS}`);
    await runIfKnown(connection, `SET SESSION max_statement_time = ${STATEMENT_SECONDS}`);
    // Should the server end the transaction on its own, what follows must not be saved one by one.
    await run(connection, 'SET SESSION autocommit = 0');
    await run(connection, 'START TRANSACTION READ WRITE');
    await run(connection, `SAVEPOINT ${SAVEPOINT}`);
  }

  async quoting(): Promise<Quoting> {
    const [[mode] = []] = await this.select('SELECT @@SESSION.sql_mode');
    return readMysqlQuoting(mode ?? '');
  }

  async lockRows(target: Target, key: RowValues, columns: readonly string[]): Promise<DatabaseCell[][]> {
    const names = columns.map((column) => quoteName('mysql', column));
    const repeated = Object.keys(key)
      .filter((column) => mysqlKindOf(columnOf(target, column).type) === 'timestamp')
      .map((column) => quoteName('mysql', column))
      .flatMap((name) => CLOCK_SHIFTS.map((shift) => `FROM_UNIXTIME(UNIX_TIMESTAMP(${name}) + ${shift}) = ${name}`));
    const where = whereKey('mysql', key, keyWriterFor(target));
    // Read as text, as everywhere else in the app: a prepared statement would send some values in another form.
    const rows = await this.select(
      `SELECT ${[...names, ...repeated].join(', ')} FROM ${toSqlName('mysql', target.name)} ${where} LIMIT 2 FOR UPDATE`,
    );
    if (rows.some((row) => row.slice(names.length).includes('1'))) {
      throw changeRefused('When the clocks are turned back, this time happens twice, so the row is not certain.');
    }
    return rows;
  }

  async update(target: Target, key: RowValues, after: RowValues): Promise<RowOutcome> {
    const affectedRows = await this.execute(target, (commands) => commands.update(key, after));
    const changedKey = Object.fromEntries(
      Object.entries(key).map(([column, value]) => [
        column,
        Object.hasOwn(after, column) ? (after[column] ?? null) : value,
      ]),
    );
    return { affectedRows, altered: affectedRows === 1 ? await this.findAltered(target, changedKey, after) : null };
  }

  async insert(target: Target, values: RowValues): Promise<RowOutcome> {
    const affectedRows = await this.execute(target, (commands) => commands.insert(values));
    const [[createdId] = []] = await this.select('SELECT LAST_INSERT_ID()');
    const names = target.columns.filter(({ isPrimary }) => isPrimary).map(({ name }) => name);
    const isCreated = (name: string): boolean => (Object.hasOwn(values, name) ? values[name] : null) === null;
    if (names.filter(isCreated).length > 1) throw changeRefused(`Fill in ${names.join(' and ')}.`);
    const key = Object.fromEntries(
      names.map((name) => [name, isCreated(name) ? (createdId ?? null) : (values[name] ?? null)]),
    );
    // NULL asks the server for a new number.
    const typed = Object.fromEntries(
      Object.entries(values).filter(([name]) => !names.includes(name) || !isCreated(name)),
    );
    return { affectedRows, altered: await this.findAltered(target, key, typed) };
  }

  async remove(target: Target, key: RowValues): Promise<RowOutcome> {
    return { affectedRows: await this.execute(target, (commands) => commands.remove(key)), altered: null };
  }

  run(sql: string): Promise<number> {
    return new Promise((resolve, reject) => {
      this.connection.query<ResultSetHeader | never[]>(
        { sql: `${this.mark} ${sql}`, rowsAsArray: true, typeCast: false },
        (error, result) => {
          if (error) reject(error);
          // With RETURNING, MariaDB answers with the rows.
          else resolve(Array.isArray(result) ? result.length : result.affectedRows);
        },
      );
    });
  }

  async assertStillOpen(): Promise<void> {
    try {
      await run(this.connection, `RELEASE SAVEPOINT ${SAVEPOINT}`);
      await run(this.connection, `SAVEPOINT ${SAVEPOINT}`);
    } catch (error) {
      if (errorNumber(error) !== NO_SUCH_SAVEPOINT) throw error;
      throw changeRefused('The database ended the transaction on its own.');
    }
  }

  commit(): Promise<void> {
    return run(this.connection, 'COMMIT');
  }

  isUndoneBy(commitError: unknown): boolean {
    return UNDONE_BY_COMMIT.has(errorNumber(commitError));
  }

  async rollback(): Promise<boolean> {
    await run(this.connection, 'ROLLBACK');
    // Triggers that this login may not see can write to tables such as MyISAM. Only now the server tells.
    const warnings = await this.select('SHOW WARNINGS');
    return !warnings.some(([, code]) => code === NOT_WHOLLY_UNDONE);
  }

  private async findAltered(target: Target, key: RowValues, values: RowValues): Promise<RowOutcome['altered']> {
    const names = Object.keys(values);
    const rows = await this.lockRows(target, key, names.length === 0 ? Object.keys(key) : names);
    const [row] = rows;
    if (!row || rows.length > 1) {
      throw changeRefused(
        'The database stored another key than the one that was typed, or the key has to be filled in.',
      );
    }
    for (const [index, column] of names.entries()) {
      const [typed, stored] = [values[column] ?? null, row[index] ?? null];
      if (!isStoredAsTyped(mysqlKindOf(columnOf(target, column).type), typed, stored)) return { column, typed, stored };
    }
    return null;
  }

  private execute(target: Target, write: (commands: RowCommands) => string): Promise<number> {
    const values: DatabaseCell[] = [];
    const store = (value: DatabaseCell): string => {
      values.push(value);
      return '?';
    };
    const sql = write(new RowCommands('mysql', target, { store, ...keyWriterFor(target) }));
    return new Promise((resolve, reject) => {
      this.connection.execute<ResultSetHeader>(`${this.mark} ${sql}`, values, (error, result) => {
        if (error) reject(error);
        else resolve(result.affectedRows);
      });
    });
  }

  private select(sql: string): Promise<DatabaseCell[][]> {
    return new Promise((resolve, reject) => {
      this.connection.query<never[]>(
        { sql: `${this.mark} ${sql}`, rowsAsArray: true, typeCast: (field) => field.buffer() },
        (error, rows, fields: FieldPacket[]) => {
          if (error) {
            reject(error);
            return;
          }
          const columns = fields.map(toColumn);
          const read = (row: unknown): DatabaseCell[] =>
            (Array.isArray(row) ? row : []).map((value: unknown, index) =>
              toCell(value, { isBinary: columns[index]?.isBinary ?? false, isWhole: false }),
            );
          resolve(rows.map(read));
        },
      );
    });
  }
}
