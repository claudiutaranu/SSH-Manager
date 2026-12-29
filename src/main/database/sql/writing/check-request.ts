import type { DatabaseCell, SqlEngine, TableName } from '@shared/database.js';
import type { EditableTable, EditObstacle, RowChange, RowValues } from '@shared/database-changes.js';
import { holdsBytes, toBytes } from './byte-keys.js';
import { changeRefused } from './change-errors.js';
import { mysqlKindOf } from './mysql-column-kind.js';
import { columnOf, type Target } from './write-session.js';

const OBSTACLES: Record<EditObstacle, string> = {
  view: 'is a view, so its rows can only be changed in the tables behind it.',
  'no-primary-key': 'has no primary key, so nothing says for sure which row is meant.',
  'no-transactions': 'cannot undo changes, so a failure could leave half of them behind.',
};
const INTEGER = /^-?\d+$/;

function assertKnown(target: Target, values: RowValues): void {
  for (const [name, value] of Object.entries(values)) {
    if (!target.columns.some((column) => column.name === name)) {
      throw changeRefused(`The table ${target.name.table} has no column ${name}.`);
    }
    // Half of a pair would be saved as another letter.
    if (value?.isWellFormed() === false) throw changeRefused(`The value for ${name} contains a broken letter.`);
  }
}

function assertCanBeSet(target: Target, values: RowValues): void {
  for (const name of Object.keys(values)) {
    if (!columnOf(target, name).isEditable) throw changeRefused(`The column ${name} cannot be changed here.`);
  }
}

function assertUsableInKey(engine: SqlEngine, type: string, value: DatabaseCell): void {
  if (value === null) throw changeRefused('A primary key is never NULL.');
  if (holdsBytes(engine, type)) {
    toBytes(value);
    return;
  }
  if (engine !== 'mysql') return;
  const kind = mysqlKindOf(type);
  if (kind === 'float' || kind === 'unusable') {
    throw changeRefused(`A key of the type ${type} does not name its row exactly.`);
  }
  if (kind === 'integer' && !INTEGER.test(value)) throw changeRefused(`"${value}" is no whole number.`);
}

function assertWholeKey(engine: SqlEngine, target: Target, key: RowValues): void {
  const primary = target.columns.filter(({ isPrimary }) => isPrimary);
  const isWhole = primary.length === Object.keys(key).length && primary.every(({ name }) => Object.hasOwn(key, name));
  if (!isWhole) {
    throw changeRefused(`A row of ${target.name.table} is named by ${primary.map(({ name }) => name).join(' and ')}.`);
  }
  for (const { name, type } of primary) assertUsableInKey(engine, type, key[name] ?? null);
}

function assertValid(engine: SqlEngine, target: Target, change: RowChange): void {
  if (change.type === 'insert') {
    assertKnown(target, change.values);
    assertCanBeSet(target, change.values);
    return;
  }
  assertKnown(target, change.key);
  assertKnown(target, change.before);
  assertWholeKey(engine, target, change.key);
  if (change.type === 'delete') return;
  assertKnown(target, change.after);
  assertCanBeSet(target, change.after);
  const names = Object.keys(change.after);
  if (names.length === 0) throw changeRefused('No column of the row is changed.');
  const unseen = names.find((name) => !Object.hasOwn(change.before, name));
  if (unseen !== undefined) throw changeRefused(`The present value of ${unseen} is missing.`);
}

/** Does not trust that the page asks only for what it was offered. */
export function checkRequest(
  engine: SqlEngine,
  request: { name: TableName; changes: readonly RowChange[] },
  { columns, obstacle }: EditableTable,
): Target {
  const { name, changes } = request;
  if (obstacle !== null) throw changeRefused(`${name.table} ${OBSTACLES[obstacle]}`);
  const target = { name, columns };
  for (const change of changes) assertValid(engine, target, change);
  return target;
}
