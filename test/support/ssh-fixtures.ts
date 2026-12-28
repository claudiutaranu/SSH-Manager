import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import ssh2, { type AuthContext, type Prompt, type Session } from 'ssh2';
import { onTestFinished } from 'vitest';

import type { KnownHost, VaultData, VaultHost } from '@main/vault/vault-schema.js';
import { buildHost } from './vault-fixtures.js';

const SSHD_PATH = '/usr/sbin/sshd';
const LOCALHOST = '127.0.0.1';
const START_ATTEMPTS = 100;
const START_RETRY_MS = 50;

export const hasSshd = existsSync(SSHD_PATH);

const TEST_PASSPHRASE = 'test-passphrase';

function generateKey(path: string, passphrase = ''): void {
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', passphrase, '-f', path]);
}

async function findFreePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, LOCALHOST, resolve));
  const { port } = portOf(server.address());
  await new Promise((resolve) => server.close(resolve));
  return port;
}

function portOf(address: AddressInfo | string | null): AddressInfo {
  if (address === null || typeof address === 'string') throw new Error('Expected a TCP address');
  return address;
}

async function waitForPort(port: number): Promise<void> {
  for (let attempt = 0; attempt < START_ATTEMPTS; attempt += 1) {
    const isOpen = await new Promise<boolean>((resolve) => {
      const socket = connect(port, LOCALHOST);
      socket.once('connect', () => {
        socket.destroy();
        resolve(true);
      });
      socket.once('error', () => {
        resolve(false);
      });
    });
    if (isOpen) return;
    await delay(START_RETRY_MS);
  }
  throw new Error('sshd did not start');
}

export type SshSandbox = {
  directory: string;
  host: VaultHost;
  keys: VaultData['keys'];
  knownHost: KnownHost;
  expectedFingerprint: string;
};

/** A real OpenSSH server for the current user, reachable only from this machine. */
export async function startSshd(extraSettings: readonly string[] = []): Promise<SshSandbox> {
  const directory = await mkdtemp(join(tmpdir(), 'sshd-'));
  const path = (name: string): string => join(directory, name);
  generateKey(path('host_key'));
  generateKey(path('user_key'), TEST_PASSPHRASE);
  await writeFile(path('authorized_keys'), await readFile(path('user_key.pub')), { mode: 0o600 });
  if (userInfo().uid === 0) await mkdir('/run/sshd', { recursive: true });

  const port = await findFreePort();
  const settings = [
    `ListenAddress ${LOCALHOST}`,
    `Port ${port}`,
    `HostKey ${path('host_key')}`,
    'PidFile none',
    `AuthorizedKeysFile ${path('authorized_keys')}`,
    'StrictModes no',
    'PasswordAuthentication no',
    'PermitRootLogin prohibit-password',
    'Subsystem sftp internal-sftp',
    ...extraSettings,
  ];
  await writeFile(path('sshd_config'), settings.join('\n'));
  const server = spawn(SSHD_PATH, ['-D', '-f', path('sshd_config')], { stdio: 'ignore' });
  onTestFinished(async () => {
    server.kill();
    await rm(directory, { recursive: true, force: true });
  });
  await waitForPort(port);

  const [, publicKey = ''] = (await readFile(path('host_key.pub'), 'utf8')).split(' ');
  const [, expectedFingerprint = ''] = execFileSync('ssh-keygen', ['-lf', path('host_key.pub')], {
    encoding: 'utf8',
  }).split(' ');
  const keyId = randomUUID();
  const privateKey = await readFile(path('user_key'), 'utf8');
  return {
    directory,
    host: buildHost({
      hostname: LOCALHOST,
      port,
      username: userInfo().username,
      authentication: { type: 'key', keyId },
    }),
    keys: [{ id: keyId, label: 'test', privateKey, passphrase: TEST_PASSPHRASE }],
    knownHost: { hostname: LOCALHOST, port, publicKey },
    expectedFingerprint,
  };
}

export type PasswordServer = { host: VaultHost; knownHost: KnownHost; receivedPasswords: string[] };

type AuthenticationListener = (attempt: AuthContext) => void;
type FakeServer = { host: VaultHost; knownHost: KnownHost };

async function startFakeServer(
  onAuthentication: AuthenticationListener,
  onSession: (session: Session) => void = () => undefined,
): Promise<FakeServer> {
  const { private: hostKey, public: hostPublicKey } = ssh2.utils.generateKeyPairSync('ed25519');
  const server = new ssh2.Server({ hostKeys: [hostKey] }, (client) => {
    client.on('error', () => undefined);
    client.on('authentication', onAuthentication);
    client.on('session', (accept) => {
      onSession(accept());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, LOCALHOST, resolve));
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  );

  const { port } = portOf(server.address());
  const [, publicKey = ''] = hostPublicKey.split(' ');
  return {
    host: buildHost({ hostname: LOCALHOST, port }),
    knownHost: { hostname: LOCALHOST, port, publicKey: publicKey.trim() },
  };
}

/** Records every password it receives, to prove when none was sent. */
export async function startPasswordServer(
  acceptedPassword: string,
): Promise<FakeServer & { receivedPasswords: string[] }> {
  const receivedPasswords: string[] = [];
  const server = await startFakeServer((attempt) => {
    if (attempt.method !== 'password') {
      attempt.reject(['password']);
      return;
    }
    receivedPasswords.push(attempt.password);
    if (attempt.password === acceptedPassword) attempt.accept();
    else attempt.reject();
  });
  return { ...server, receivedPasswords };
}

type PromptServerOptions = { questions: Prompt[]; answer: string };

/** Refuses direct passwords and asks questions instead, like many PAM setups. */
export async function startPromptServer({
  questions,
  answer,
}: PromptServerOptions): Promise<FakeServer & { answers: string[] }> {
  const answers: string[] = [];
  const server = await startFakeServer((attempt) => {
    if (attempt.method !== 'keyboard-interactive') {
      attempt.reject(['keyboard-interactive']);
      return;
    }
    attempt.prompt(questions, (received) => {
      answers.push(...received);
      if (received.length === 1 && received[0] === answer) attempt.accept();
      else attempt.reject();
    });
  });
  return { ...server, answers };
}

/** Accepts connections but never speaks SSH, like a wrong port or a server that is overloaded. */
export async function startSilentServer(onConnect: (socket: Socket) => void): Promise<VaultHost> {
  const server = createServer((socket) => {
    socket.on('error', () => undefined);
    onConnect(socket);
  });
  await new Promise<void>((resolve) => server.listen(0, LOCALHOST, resolve));
  onTestFinished(() => {
    server.close();
  });
  return buildHost({ hostname: LOCALHOST, port: portOf(server.address()).port });
}

const SFTP_VERSION_PACKET = Buffer.from([0, 0, 0, 5, 2, 0, 0, 0, 3]);
const UNKNOWN_PACKET = Buffer.from([0, 0, 0, 1, 99]);

/** Starts SFTP normally, then breaks the protocol as soon as it is asked for something. */
export function startBrokenSftpServer(): Promise<FakeServer> {
  return startFakeServer(
    (attempt) => {
      attempt.accept();
    },
    (session) => {
      session.on('subsystem', (accept) => {
        const channel = accept();
        channel.write(SFTP_VERSION_PACKET);
        channel.on('data', (data: Buffer) => {
          const isFirstPacket = data[4] === 1;
          if (!isFirstPacket) channel.write(UNKNOWN_PACKET);
        });
      });
    },
  );
}
