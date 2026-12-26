export type SshErrorCode =
  | 'HOST_KEY_CHANGED'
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

/** First contact with a server. The app shows the fingerprint and asks before trusting it. */
export class UnknownHostKeyError extends Error {
  readonly publicKey: string;
  readonly fingerprint: string;

  constructor(address: string, identity: { publicKey: string; fingerprint: string }) {
    super(`${address} is not trusted yet (${identity.fingerprint})`);
    this.name = 'UnknownHostKeyError';
    this.publicKey = identity.publicKey;
    this.fingerprint = identity.fingerprint;
  }
}
