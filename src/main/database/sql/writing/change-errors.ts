import type { DatabaseCell } from '@shared/database.js';
import type { RowValues } from '@shared/database-changes.js';
import { AppError } from '../../../app-error.js';
import { toDatabaseError } from '../../database-errors.js';
import { shorten } from '../../shorten.js';

const SHOWN_LENGTH = 80;
const NOTHING_SAVED = 'Nothing was saved.';
/** Lock wait timeout and deadlock, in both kinds of servers. */
const BUSY_ERRORS = new Set<unknown>([1205, 1213, '55P03', '40P01', '40001']);

export function showValue(value: DatabaseCell): string {
  return value === null ? 'NULL' : `"${shorten(value, SHOWN_LENGTH)}"`;
}

/** Such as: The row with id = "5" in orders. */
export function nameRow(table: string, key: RowValues): string {
  const parts = Object.entries(key).map(([column, value]) => `${column} = ${showValue(value)}`);
  return `The row with ${parts.join(', ')} in ${table}`;
}

export function rowChanged(message: string): AppError {
  return new AppError('DATABASE_ROW_CHANGED', `${message} ${NOTHING_SAVED}`);
}

export function changeRefused(message: string): AppError {
  return new AppError('DATABASE_CHANGE_REFUSED', `${message} ${NOTHING_SAVED}`);
}

/** For a ROLLBACK that could not take back everything. Other claims about what was saved would be wrong then. */
export function notWhollyUndone(error: unknown = null): AppError {
  const reason = error instanceof AppError ? error.message.replace(NOTHING_SAVED, '') : '';
  return new AppError(
    'DATABASE_CHANGE_REFUSED',
    `${reason}Your change was undone, but a trigger also wrote to a table that cannot undo anything, so that part stayed.`,
    { cause: error },
  );
}

export function changeUnknown(error: unknown): AppError {
  return new AppError(
    'DATABASE_CHANGE_UNKNOWN',
    'The connection was lost at the very moment of saving, so it is not known whether the changes were saved. Look at the rows before you try again.',
    { cause: error },
  );
}

function reasonOf(error: Error): unknown {
  if ('errno' in error && typeof error.errno === 'number') return error.errno;
  return 'code' in error ? error.code : undefined;
}

/** Only for errors before the end of a transaction: it says that nothing was saved. */
export function toChangeError(error: unknown, subject: string | null = null): Error {
  const known = toDatabaseError(error);
  if (!(known instanceof AppError)) return known;
  const prefix = subject === null ? '' : `${subject}: `;
  if (error instanceof Error && !(error instanceof AppError) && BUSY_ERRORS.has(reasonOf(error))) {
    return changeRefused(`${prefix}Someone else is changing the same rows right now. Try again in a moment.`);
  }
  switch (known.code) {
    case 'DATABASE_TOO_SLOW':
      return changeRefused(`${prefix}It took too long, so it was stopped and undone.`);
    case 'DATABASE_FAILED':
    case 'DATABASE_READ_ONLY':
      return changeRefused(`${prefix}The database refused: ${known.message.replace(/\.?$/, '.')}`);
    default:
      return known;
  }
}
