import { Client, type ClientChannel } from 'ssh2';

import type { VaultData, VaultHost } from '../vault/vault-schema.js';
import { findTrustProblem } from './host-trust.js';
import { SftpSession } from './sftp-session.js';
import { resolveCredentials } from './ssh-credentials.js';
import { SshError } from './ssh-errors.js';

export type TerminalSize = { columns: number; rows: number };

export type ConnectOptions = {
  host: VaultHost;
  vault: Pick<VaultData, 'keys' | 'knownHosts'>;
  agentSocket?: string | undefined;
};

const CONNECT_TIMEOUT_MS = 15_000;
const KEEPALIVE_INTERVAL_MS = 20_000;
const MAX_MISSED_KEEPALIVES = 3;
const TERMINAL_TYPE = 'xterm-256color';

function toConnectError(error: Error, host: VaultHost): SshError {
  const target = `${host.username}@${host.hostname}:${host.port}`;
  if ('level' in error && error.level === 'client-authentication') {
    return new SshError('AUTHENTICATION_FAILED', `${target} rejected the credentials`, { cause: error });
  }
  return new SshError('UNREACHABLE', `Could not connect to ${target}: ${error.message}`, { cause: error });
}

/** One authenticated connection. The terminal and SFTP share it, so there is a single login. */
export class SshConnection {
  private readonly client: Client;
  private closed = false;

  private constructor(client: Client) {
    this.client = client;
    client.on('close', () => {
      this.closed = true;
    });
    // Without a listener, a dropped network would crash the whole app; 'close' always follows.
    client.on('error', () => undefined);
  }

  static async open({ host, vault, agentSocket }: ConnectOptions): Promise<SshConnection> {
    const credentials = resolveCredentials(host, vault.keys, agentSocket);
    const client = new Client();
    let trustProblem: Error | null = null;

    await new Promise<void>((resolve, reject) => {
      const fail = (error: Error): void => {
        client.destroy();
        reject(trustProblem ?? error);
      };
      client.once('ready', resolve);
      client.once('error', (error) => {
        fail(toConnectError(error, host));
      });
      client.once('close', () => {
        fail(new SshError('UNREACHABLE', `${host.hostname}:${host.port} closed the connection`));
      });
      try {
        client.connect({
          host: host.hostname,
          port: host.port,
          username: host.username,
          readyTimeout: CONNECT_TIMEOUT_MS,
          keepaliveInterval: KEEPALIVE_INTERVAL_MS,
          keepaliveCountMax: MAX_MISSED_KEEPALIVES,
          // Runs before any password or key is used, so an impostor server receives neither.
          hostVerifier: (key: Buffer): boolean => {
            trustProblem = findTrustProblem(host, key, vault.knownHosts);
            return trustProblem === null;
          },
          ...credentials,
        });
      } catch (error) {
        fail(new SshError('MISSING_CREDENTIALS', 'The private key or its passphrase is not valid', { cause: error }));
      }
    });
    return new SshConnection(client);
  }

  get isClosed(): boolean {
    return this.closed;
  }

  onClose(listener: () => void): void {
    this.client.once('close', listener);
  }

  openShell({ columns, rows }: TerminalSize): Promise<ClientChannel> {
    this.assertOpen();
    return new Promise((resolve, reject) => {
      this.client.shell({ term: TERMINAL_TYPE, cols: columns, rows }, (error, channel) => {
        if (error) reject(error);
        else resolve(channel);
      });
    });
  }

  openSftp(): Promise<SftpSession> {
    this.assertOpen();
    return new Promise((resolve, reject) => {
      this.client.sftp((error, sftp) => {
        if (error) reject(new SshError('SFTP_FAILED', 'The server does not allow SFTP', { cause: error }));
        else resolve(new SftpSession(sftp));
      });
    });
  }

  close(): void {
    this.client.end();
  }

  private assertOpen(): void {
    if (this.closed) throw new SshError('CLOSED', 'The connection is closed');
  }
}
