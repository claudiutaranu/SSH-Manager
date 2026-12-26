export type AppErrorCode =
  | 'HOST_NOT_FOUND'
  | 'KEY_IN_USE'
  | 'PASSWORD_REQUIRED'
  | 'SESSION_NOT_FOUND'
  | 'IMPORT_INVALID'
  | 'NOT_A_FILE';

export class AppError extends Error {
  readonly code: AppErrorCode;

  constructor(code: AppErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AppError';
    this.code = code;
  }
}
