export type VaultErrorCode =
  | 'ALREADY_EXISTS'
  | 'NOT_FOUND'
  | 'LOCKED'
  | 'WRONG_PASSWORD'
  | 'WRONG_RECOVERY_KEY'
  | 'WEAK_PASSWORD'
  | 'CORRUPTED'
  | 'CONFLICT';

/** Messages never contain secrets, so callers can log them safely. */
export class VaultError extends Error {
  readonly code: VaultErrorCode;

  constructor(code: VaultErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VaultError';
    this.code = code;
  }
}
