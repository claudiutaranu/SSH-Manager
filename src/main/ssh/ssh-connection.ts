import { Client, type ClientChannel, type KeyboardInteractiveCallback, type Prompt } from 'ssh2';

import type { VaultData, VaultHost } from '../vault/vault-schema.js';
import { ConnectionLog, type StepListener } from './connection-log.js';
import { findTrustProblem } from './host-trust.js';
import type { CommandResult } from './server-shell.js';
import { SftpSession } from './sftp-session.js';
import { resolveCredentials } from './ssh-credentials.js';
import { SshError } from './ssh-errors.js';

export type TerminalSize = { columns: number; rows: number };

export type ConnectOptions = {
  host: VaultHost;
  vault: Pick<VaultData, 'keys' | 'knownHosts'>;
  agentSocket?: string | undefined;
  onStep?: StepListener;
};

export type TunnelTarget = { hostname: string; port: number };

/** What a server answers when tunnels are turned off in its settings. */
const ADMINISTRATIVELY_PROHIBITED = 1;
const TUNNEL_SOURCE = '127.0.0.1';
export const CONNECT_TIMEOUT_MS = 15_000;
const KEEPALIVE_INTERVAL_MS = 20_000;
const MAX_MISSED_KEEPALIVES = 3;
/** Commands of this app answer with a few words. A start-up file of the shell may print more. */
const MAX_OUTPUT_LENGTH = 100_000;
const TERMINAL_TYPE = 'xterm-256color';

function toConnectError(error: Error, host: VaultHost): SshError {
  const target = `${host.username}@${host.hostname}:${host.port}`;
  if ('level' in error && error.level === 'client-authentication') {
    return new SshError('AUTHENTICATION_FAILED', `${target} rejected the credentials`, { cause: error });
  }
  return new SshError('UNREACHABLE', `Could not connect to ${target}: ${error.message}`, { cause: error });
}

/* eslint-disable max-params -- ssh2 defines the signature of this event */
/**
 * Some servers ask for the password as a question instead of accepting it directly. Only a
 * single hidden question is answered, and only once: anything else, such as a one-time code,
 * is not the password.
 */
function answerPasswordPrompt(client: Client, password: string): void {
  let hasAnswered = false;
  client.on(
    'keyboard-interactive',
    (
      _name: string,
      _instructions: string,
      _language: string,
      prompts: Prompt[],
      finish: KeyboardInteractiveCallback,
    ) => {
      const isPasswordPrompt = !hasAnswered && prompts.length === 1 && prompts[0]?.echo === false;
      if (isPasswordPrompt) hasAnswered = true;
      finish(isPasswordPrompt ? [password] : []);
    },
  );
}
/* eslint-enable max-params */

/** One authenticated connection. The terminal and SFTP share it, so there is a single login. */
export class SshConnection {
  private readonly client: Client;
  private closed = false;

  private constructor(client: Client) {
    this.client = client;
    client.on('close', () => {
      this.closed = true;
    });
  }

  static async open({ host, vault, agentSocket, onStep = () => undefined }: ConnectOptions): Promise<SshConnection> {
    const credentials = resolveCredentials(host, vault.keys, agentSocket);
    const client = new Client();
    // One failure can be reported several times, also after the attempt has ended, and an error
    // without a listener closes the whole app. This one stays; 'close' always follows an error.
    client.on('error', () => undefined);
    const log = new ConnectionLog(host, onStep);
    let trustProblem: Error | null = null;
    let hasEnded = false;
    log.start();
    if (credentials.password !== undefined) answerPasswordPrompt(client, credentials.password);

    await new Promise<void>((resolve, reject) => {
      const fail = (error: Error): void => {
        client.destroy();
        reject(trustProblem ?? error);
      };
      const explain = (error: Error): void => {
        // An unknown server key is a question for the user, not a failure.
        if (!hasEnded && trustProblem === null) log.fail(error);
        hasEnded = true;
      };
      client.once('connect', () => {
        // Otherwise the system holds back every key until the server has confirmed the one before it.
        client.setNoDelay(true);
        log.reached();
      });
      client.once('handshake', () => {
        log.verified();
      });
      client.once('ready', () => {
        hasEnded = true;
        log.loggedIn();
        resolve();
      });
      client.once('error', (error) => {
        explain(error);
        fail(toConnectError(error, host));
      });
      client.once('close', () => {
        explain(new Error('it closed the connection'));
        fail(new SshError('UNREACHABLE', `${host.hostname}:${host.port} closed the connection`));
      });
      try {
        client.connect({
          host: host.hostname,
          port: host.port,
          username: host.username,
          readyTimeout: CONNECT_TIMEOUT_MS,
          debug: (message) => {
            if (!hasEnded) log.readDebug(message);
          },
          keepaliveInterval: KEEPALIVE_INTERVAL_MS,
          keepaliveCountMax: MAX_MISSED_KEEPALIVES,
          // Runs before any password or key is used, so an impostor server receives neither.
          hostVerifier: (key: Buffer): boolean => {
            trustProblem = findTrustProblem(host, key, vault.knownHosts);
            return trustProblem === null;
          },
          tryKeyboard: credentials.password !== undefined,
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
        else resolve(new SftpSession(sftp, (command) => this.run(command)));
      });
    });
  }

  /** Never fails: a server that runs no commands simply gives no code. */
  private run(command: string): Promise<CommandResult> {
    return new Promise((resolve) => {
      let output = '';
      let code: number | null = null;
      const finish = (): void => {
        resolve({ code, output });
      };
      if (this.closed) {
        finish();
        return;
      }
      this.client.once('close', finish);
      this.client.exec(command, (error, channel) => {
        if (error) {
          finish();
          return;
        }
        channel.on('error', () => undefined);
        channel.on('data', (data: Buffer) => {
          if (output.length < MAX_OUTPUT_LENGTH) output += data.toString();
        });
        channel.stderr.resume();
        channel.on('exit', (exitCode: number | null) => {
          code = exitCode;
        });
        channel.on('close', () => {
          this.client.off('close', finish);
          finish();
        });
        channel.end();
      });
    });
  }

  /** Reaches a service that only the server can see, without opening a port on either side. */
  openTunnel({ hostname, port }: TunnelTarget): Promise<ClientChannel> {
    this.assertOpen();
    return new Promise((resolve, reject) => {
      this.client.forwardOut(TUNNEL_SOURCE, 0, hostname, port, (error, channel) => {
        if (!error) {
          // A database that goes away must not close the app. Its queries fail on their own.
          channel.on('error', () => undefined);
          resolve(channel);
          return;
        }
        const isForbidden = 'reason' in error && error.reason === ADMINISTRATIVELY_PROHIBITED;
        const code = isForbidden ? 'TUNNEL_FORBIDDEN' : 'TUNNEL_FAILED';
        reject(new SshError(code, `The server could not reach ${hostname}:${port}`, { cause: error }));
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
