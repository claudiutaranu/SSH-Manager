export type AppErrorCode =
  | 'HOST_NOT_FOUND'
  | 'GROUP_NOT_FOUND'
  | 'GROUP_EXISTS'
  | 'KEY_IN_USE'
  | 'PASSWORD_REQUIRED'
  | 'SESSION_NOT_FOUND'
  | 'IMPORT_INVALID'
  | 'IMPORT_EXPIRED'
  | 'LOCAL_FOLDER_UNAVAILABLE'
  | 'TOUCH_ID_UNAVAILABLE'
  | 'TOUCH_ID_NEEDS_PASSWORD'
  | 'TOUCH_ID_REFUSED'
  | 'SHARE_INVALID'
  | 'SHARE_WRONG_PASSWORD'
  | 'SHARE_NOT_CHOSEN'
  | 'NOT_A_FILE'
  | 'TOO_MANY_FILES'
  | 'TRANSFER_RUNNING'
  | 'FILE_BUSY'
  | 'TRANSFER_STOPPED'
  | 'TRANSFER_LEFT_INCOMPLETE'
  | 'NOT_TEXT'
  | 'FILE_TOO_LARGE'
  | 'FILE_CHANGED'
  | 'SAVE_INTERRUPTED'
  | 'SAVE_UNDONE'
  | 'DATABASE_NO_LOGIN'
  | 'DATABASE_LOGIN_FAILED'
  | 'DATABASE_READ_ONLY'
  | 'DATABASE_TOO_SLOW'
  | 'DATABASE_CLOSED'
  | 'DATABASE_FAILED'
  | 'DATABASE_ROW_CHANGED'
  | 'DATABASE_CHANGE_REFUSED'
  | 'DATABASE_CHANGE_UNKNOWN'
  | 'DATABASE_CHANGE_EXPIRED'
  | 'TUNNEL_FAILED';

export class AppError extends Error {
  readonly code: AppErrorCode;

  constructor(code: AppErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AppError';
    this.code = code;
  }
}
