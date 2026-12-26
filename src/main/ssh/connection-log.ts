import type { ConnectionStep } from '@shared/ipc-contract.js';
import type { VaultHost } from '../vault/vault-schema.js';

export type StepListener = (step: ConnectionStep) => void;

/** How far an attempt got, which is what tells one cause of failure from another. */
type Progress = {
  hasReachedServer: boolean;
  isSshServer: boolean;
  /** The ways to log in that the server offers this user. Null until it says so. */
  acceptedMethods: string | null;
};

const REMOTE_IDENTITY = /^Remote ident: '(.+)'$/;
const REFUSED_LOGIN = /^Inbound: Received USERAUTH_FAILURE \((.*)\)$/;
const LOGIN_ATTEMPT = /^Outbound: Sending USERAUTH_REQUEST \((password|keyboard-interactive|publickey)( -- check)?\)$/;

const ATTEMPTS: Readonly<Record<string, string>> = {
  password: 'Sending the password',
  'keyboard-interactive': 'Waiting for the server to ask for the password',
  publickey: 'Offering the key',
};

const NETWORK_PROBLEMS: Readonly<Record<string, string>> = {
  ENOTFOUND: 'This name does not exist. Check the address for typing mistakes.',
  EAI_AGAIN: 'The name could not be looked up. Check your internet connection.',
  ECONNREFUSED: 'The computer answers, but nothing listens on this port. Check the port, and that SSH is running.',
  EHOSTUNREACH: 'There is no route to this address. Check that you are on the right network or VPN.',
  ENETUNREACH: 'There is no route to this address. Check that you are on the right network or VPN.',
  ETIMEDOUT: 'Nothing answered. The server may be off, behind a firewall, or reachable only through a VPN.',
};

function listMethods(methods: string): string {
  return methods === '' ? 'nothing' : methods.split(',').join(', ');
}

/**
 * Turns what happens during a login into steps a person can follow. Only messages known to be
 * harmless are translated; everything else the library reports is dropped.
 */
export class ConnectionLog {
  private readonly progress: Progress = { hasReachedServer: false, isSshServer: false, acceptedMethods: null };

  constructor(
    private readonly host: VaultHost,
    private readonly report: StepListener,
  ) {}

  start(): void {
    this.add('info', `Connecting to ${this.host.hostname}, port ${this.host.port}`);
  }

  reached(): void {
    this.progress.hasReachedServer = true;
    this.add('done', 'The server answered');
  }

  verified(): void {
    this.add('done', 'The server key is the one you trust, and the connection is encrypted');
    this.add('info', `Logging in as ${this.host.username}`);
  }

  loggedIn(): void {
    this.add('done', 'Logged in');
  }

  fail(error: Error): void {
    this.add('failed', this.explain(error));
  }

  /** Receives every debug message of the library. */
  readDebug(message: string): void {
    const identity = REMOTE_IDENTITY.exec(message)?.[1];
    if (identity !== undefined) {
      this.progress.isSshServer = true;
      this.add('info', `It runs ${identity}`);
      return;
    }
    const attempt = LOGIN_ATTEMPT.exec(message);
    // A key is checked first and then used; one line for both is enough.
    const isSecondHalf = attempt?.[1] === 'publickey' && attempt[2] === undefined;
    if (attempt?.[1] !== undefined && !isSecondHalf) this.add('info', ATTEMPTS[attempt[1]] ?? attempt[1]);

    const accepted = REFUSED_LOGIN.exec(message)?.[1];
    if (accepted === undefined) return;
    // The first refusal answers a question without credentials, asked only to get this list.
    const isFirst = this.progress.acceptedMethods === null;
    this.progress.acceptedMethods = accepted;
    this.add('info', isFirst ? `The server accepts: ${listMethods(accepted)}` : 'The server refused it');
  }

  private explain(error: Error): string {
    if ('level' in error && error.level === 'client-authentication') return this.explainRefusedLogin();
    const code = 'code' in error && typeof error.code === 'string' ? error.code : '';
    const known = NETWORK_PROBLEMS[code];
    if (known !== undefined) return known;
    if (!this.progress.hasReachedServer) return NETWORK_PROBLEMS.ETIMEDOUT ?? error.message;
    if (!this.progress.isSshServer) {
      return 'Something answered, but not as an SSH server. Check the port. The server may also be overloaded, or may have blocked your address after failed logins.';
    }
    return `The server ended the connection: ${error.message}`;
  }

  private explainRefusedLogin(): string {
    const { username, authentication } = this.host;
    const methods = (this.progress.acceptedMethods ?? '').split(',');
    const acceptsPassword = methods.includes('password') || methods.includes('keyboard-interactive');
    if (authentication.type === 'password') {
      return acceptsPassword
        ? `Wrong password for ${username}, or this user may not log in with one.`
        : `This server does not accept passwords for ${username}. Use an SSH key.`;
    }
    if (!methods.includes('publickey')) return `This server does not accept keys for ${username}. Use a password.`;
    const key = authentication.type === 'agent' ? 'any key from the SSH agent' : 'this key';
    return `The server does not accept ${key} for ${username}. Its public part must be in ~/.ssh/authorized_keys of that user.`;
  }

  private add(status: ConnectionStep['status'], text: string): void {
    this.report({ status, text, at: Date.now() });
  }
}
