export type SshErrorCode =
  | 'AUTHENTICATION_FAILED'
  | 'MISSING_CREDENTIALS'
  | 'UNREACHABLE'
  | 'CLOSED'
  | 'ALREADY_EXISTS'
  | 'TRANSFER_INCOMPLETE'
  | 'SFTP_FAILED';

export class SshError extends Error {
  readonly code: SshErrorCode;

  constructor(code: SshErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SshError';
    this.code = code;
  }
}

export type HostIdentity = { publicKey: string; fingerprint: string };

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
