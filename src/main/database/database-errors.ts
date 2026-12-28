import { AppError, type AppErrorCode } from '../app-error.js';
import { SshError } from '../ssh/ssh-errors.js';

/** MySQL and MariaDB number their errors, PostgreSQL gives them codes. */
const KNOWN_ERRORS: ReadonlyMap<unknown, AppErrorCode> = new Map<unknown, AppErrorCode>([
  [1045, 'DATABASE_LOGIN_FAILED'],
  [1698, 'DATABASE_LOGIN_FAILED'],
  [1792, 'DATABASE_READ_ONLY'],
  [1969, 'DATABASE_TOO_SLOW'],
  [3024, 'DATABASE_TOO_SLOW'],
  ['28P01', 'DATABASE_LOGIN_FAILED'],
  ['25006', 'DATABASE_READ_ONLY'],
  ['57014', 'DATABASE_TOO_SLOW'],
  ['57P01', 'DATABASE_CLOSED'],
]);

/** What the PostgreSQL driver notices itself has no code. */
const DRIVER_ERRORS: readonly { pattern: RegExp; code: AppErrorCode }[] = [
  { pattern: /^SASL: .*client password must be/, code: 'DATABASE_LOGIN_FAILED' },
  { pattern: /^Connection terminated/, code: 'DATABASE_CLOSED' },
];

export function toDatabaseError(error: unknown): Error {
  if (error instanceof AppError || error instanceof SshError) return error;
  if (!(error instanceof Error)) return new AppError('DATABASE_FAILED', 'Unknown database error');
  const code =
    ('errno' in error ? KNOWN_ERRORS.get(error.errno) : undefined) ??
    ('code' in error ? KNOWN_ERRORS.get(error.code) : undefined) ??
    DRIVER_ERRORS.find(({ pattern }) => pattern.test(error.message))?.code;
  return new AppError(code ?? 'DATABASE_FAILED', error.message, { cause: error });
}
