import type { DatabaseCell } from '@shared/database.js';
import type { RowChange, RowValues } from '@shared/database-changes.js';
import { shorten } from '../../shorten.js';
import { MAX_CELL_LENGTH } from '../sql-reader.js';
import { changeRefused, nameRow, rowChanged, showValue, toChangeError } from './change-errors.js';
import type { RowOutcome, Target, WriteSession } from './write-session.js';

type ExistingRowChange = Exclude<RowChange, { type: 'insert' }>;

/** Compares with the row of this moment, which nobody else can change until the transaction ends. */
async function assertAsSeen(session: WriteSession, target: Target, change: ExistingRowChange): Promise<void> {
  const { key, before } = change;
  const row = nameRow(target.name.table, key);
  const names = [...new Set([...Object.keys(key), ...Object.keys(before)])];
  const rows = await session.lockRows(target, key, names);
  const [cells] = rows;
  if (!cells) throw rowChanged(`${row} is not there any more.`);
  if (rows.length > 1) throw changeRefused(`${row} exists more than once.`);
  const now: RowValues = Object.fromEntries(names.map((name, index) => [name, cells[index] ?? null]));
  for (const [name, value] of Object.entries(key)) {
    // Many servers take "ABC" and "abc" for the same key.
    if (now[name] !== value) throw rowChanged(`${row} is now called ${showValue(now[name] ?? null)}.`);
  }
  const isChanging = (name: string): boolean => change.type === 'update' && Object.hasOwn(change.after, name);
  for (const [name, seen] of Object.entries(before)) {
    const value: DatabaseCell = now[name] ?? null;
    if (value === seen) continue;
    // Long texts are shown only in part. That is enough to recognize one, but not to write it back.
    const isShortened = value !== null && value.length > MAX_CELL_LENGTH && shorten(value, MAX_CELL_LENGTH) === seen;
    if (isShortened && !isChanging(name)) continue;
    if (isShortened) throw changeRefused(`${row}: ${name} is too long to be changed here.`);
    throw rowChanged(`${row} was changed by someone else: ${name} is now ${showValue(value)}.`);
  }
}

function apply(session: WriteSession, target: Target, change: RowChange): Promise<RowOutcome> {
  switch (change.type) {
    case 'update':
      return session.update(target, change.key, change.after);
    case 'insert':
      return session.insert(target, change.values);
    case 'delete':
      return session.remove(target, change.key);
  }
}

function subjectOf({ name }: Target, change: RowChange): string {
  return change.type === 'insert' ? `The new row in ${name.table}` : nameRow(name.table, change.key);
}

async function saveRow(session: WriteSession, target: Target, change: RowChange): Promise<void> {
  const { affectedRows, altered } = await apply(session, target, change);
  const subject = subjectOf(target, change);
  if (affectedRows !== 1) throw changeRefused(`${subject}: The change concerns ${affectedRows} rows instead of one.`);
  if (altered) {
    const { column, typed, stored } = altered;
    throw changeRefused(
      `${subject}: The database would store ${showValue(stored)} instead of ${showValue(typed)} in ${column}. Write it the way it can be stored.`,
    );
  }
}

/**
 * One after the other, inside of one transaction. The first failure ends it, and says which row it was.
 * All rows are compared before the first one changes. Otherwise a row that changes together with
 * another one would look as if someone else had changed it.
 */
export async function saveRows(session: WriteSession, target: Target, changes: readonly RowChange[]): Promise<void> {
  const forEach = async (work: (change: RowChange) => Promise<void>): Promise<void> => {
    for (const change of changes) {
      try {
        await work(change);
      } catch (error) {
        throw toChangeError(error, subjectOf(target, change));
      }
    }
  };
  await forEach(async (change) => {
    if (change.type !== 'insert') await assertAsSeen(session, target, change);
  });
  await forEach((change) => saveRow(session, target, change));
}
