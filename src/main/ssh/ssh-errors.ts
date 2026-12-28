export type SshErrorCode =
  | 'AUTHENTICATION_FAILED'
  | 'MISSING_CREDENTIALS'
  | 'UNREACHABLE'
  | 'CLOSED'
  | 'ALREADY_EXISTS'
  | 'TRANSFER_INCOMPLETE'
  | 'REPLACE_INCOMPLETE'
  | 'SFTP_FAILED'
  | 'SOURCE_CHANGED'
  | 'TUNNEL_FORBIDDEN'
  | 'TUNNEL_FAILED';

export class SshError extends Error {
  readonly code: SshErrorCode;

  constructor(code: SshErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SshError';
    this.code = code;
  }
}

type HostIdentity = { publicKey: string; fingerprint: string };

/**
 * The server's key is new, or differs from the saved one. The app shows the fingerprint and
 * lets the user decide; nothing secret has been sent at this point.
 */
export class UntrustedHostKeyError extends Error {
  readonly reason: 'unknown' | 'changed';
  readonly identity: HostIdentity;

  constructor(address: string, reason: 'unknown' | 'changed', identity: HostIdentity) {
    super(`The key of ${address} is ${reason} (${identity.fingerprint})`);
    this.name = 'UntrustedHostKeyError';
    this.reason = reason;
    this.identity = identity;
  }
}

/** What SFTP servers answer. */
export const NO_SUCH_FILE = 2;
const PERMISSION_DENIED = 3;

/** The server did not even open the file, so nothing in it has changed. */
export function isRefusal(error: unknown): boolean {
  if (!(error instanceof SshError) || !(error.cause instanceof Error) || !('code' in error.cause)) return false;
  return error.cause.code === NO_SUCH_FILE || error.cause.code === PERMISSION_DENIED;
}
