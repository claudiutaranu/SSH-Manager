import { MongoNetworkError, MongoServerError, MongoServerSelectionError } from 'mongodb';

import { AppError, type AppErrorCode } from '../../app-error.js';
import { SshError } from '../../ssh/ssh-errors.js';

const KNOWN_ERRORS: ReadonlyMap<unknown, AppErrorCode> = new Map<unknown, AppErrorCode>([
  [18, 'DATABASE_LOGIN_FAILED'],
  [50, 'DATABASE_TOO_SLOW'],
]);
/** The server adds the whole command, with its internals, to what it does not allow. */
const COMMAND_DETAILS = / to execute command \{[\s\S]*$/;

export function toMongoError(error: unknown): Error {
  if (error instanceof AppError || error instanceof SshError) return error;
  if (!(error instanceof Error)) return new AppError('DATABASE_FAILED', 'Unknown database error');
  if (error instanceof MongoServerError) {
    const code = KNOWN_ERRORS.get(error.code) ?? 'DATABASE_FAILED';
    return new AppError(code, error.message.replace(COMMAND_DETAILS, ''), { cause: error });
  }
  if (error instanceof MongoServerSelectionError) return new AppError('TUNNEL_FAILED', error.message, { cause: error });
  if (error instanceof MongoNetworkError) return new AppError('DATABASE_CLOSED', error.message, { cause: error });
  return new AppError('DATABASE_FAILED', error.message, { cause: error });
}
