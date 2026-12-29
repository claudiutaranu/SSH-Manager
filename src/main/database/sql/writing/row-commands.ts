import type { DatabaseCell, SqlEngine } from '@shared/database.js';
import type { RowChange, RowValues } from '@shared/database-changes.js';
import { quoteName, toSqlName } from '@shared/sql-names.js';
import { holdsBytes, toBytes } from './byte-keys.js';
import type { Quoting } from './sql-tokens.js';
import { columnOf, type Target } from './write-session.js';

/** Puts a value into the command: as a parameter to run it, or as text to look at. */
export type ValueWriter = {
  /** What a column is set to. */
  store: (value: DatabaseCell, column: string) => string;
  /** What the column of a key is compared with. */
  match: (value: DatabaseCell, column: string) => string;
};

const NUMBER_TYPE = /^(?:(?:tiny|small|medium|big)?int|integer|decimal|numeric|float|double|real)\b/;
/** Anything else that counts as a number, such as 1e2, may mean something else without quotes. */
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

export function whereKey(engine: SqlEngine, key: RowValues, { match }: Pick<ValueWriter, 'match'>): string {
  const parts = Object.entries(key).map(([column, value]) => `${quoteName(engine, column)} = ${match(value, column)}`);
  return `WHERE ${parts.join(' AND ')}`;
}

export class RowCommands {
  private readonly table: string;

  constructor(
    private readonly engine: SqlEngine,
    target: Target,
    private readonly writer: ValueWriter,
  ) {
    this.table = toSqlName(engine, target.name);
  }

  update(key: RowValues, after: RowValues): string {
    const parts = Object.entries(after).map(
      ([column, value]) => `${quoteName(this.engine, column)} = ${this.writer.store(value, column)}`,
    );
    return `UPDATE ${this.table} SET ${parts.join(', ')} ${whereKey(this.engine, key, this.writer)}`;
  }

  insert(values: RowValues): string {
    const entries = Object.entries(values);
    if (entries.length === 0) {
      return `INSERT INTO ${this.table} ${this.engine === 'mysql' ? '() VALUES ()' : 'DEFAULT VALUES'}`;
    }
    const names = entries.map(([column]) => quoteName(this.engine, column));
    const written = entries.map(([column, value]) => this.writer.store(value, column));
    return `INSERT INTO ${this.table} (${names.join(', ')}) VALUES (${written.join(', ')})`;
  }

  remove(key: RowValues): string {
    return `DELETE FROM ${this.table} ${whereKey(this.engine, key, this.writer)}`;
  }
}

function toLiteral({ hasBackslashEscapes }: Quoting, value: DatabaseCell, type: string): string {
  if (value === null) return 'NULL';
  if (NUMBER_TYPE.test(type) && PLAIN_NUMBER.test(value)) return value;
  const quoted = value.replaceAll("'", "''");
  return `'${hasBackslashEscapes ? quoted.replaceAll('\\', '\\\\') : quoted}'`;
}

/** The commands of a change as text. Only for looking at: running goes with parameters. */
export function previewChange(quoting: Quoting, target: Target, change: RowChange): string {
  const { engine } = quoting;
  const show = (value: DatabaseCell, column: string): string => {
    const { type } = columnOf(target, column);
    // A key of bytes, which is shown as 0x00ff.
    if (value !== null && holdsBytes(engine, type)) {
      const hex = toBytes(value).toString('hex');
      return engine === 'mysql' ? `X'${hex}'` : `'\\x${hex}'`;
    }
    return toLiteral(quoting, value, type);
  };
  const commands = new RowCommands(engine, target, { store: show, match: show });
  switch (change.type) {
    case 'update':
      return `${commands.update(change.key, change.after)};`;
    case 'insert':
      return `${commands.insert(change.values)};`;
    case 'delete':
      return `${commands.remove(change.key)};`;
  }
}
