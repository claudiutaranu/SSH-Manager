import { once } from 'node:events';
import type { Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

import { describe, expect, it, onTestFinished } from 'vitest';

import { trustHost } from '@main/ssh/host-trust.js';
import { CONNECT_TIMEOUT_MS, SshConnection, type ConnectOptions } from '@main/ssh/ssh-connection.js';
import { UntrustedHostKeyError } from '@main/ssh/ssh-errors.js';
import { EMPTY_VAULT_DATA } from '@main/vault/vault-schema.js';
import {
  hasSshd,
  startBrokenSftpServer,
  startPasswordServer,
  startPromptServer,
  startSilentServer,
  startSshd,
} from '@support/ssh-fixtures.js';
import { buildHost } from '@support/vault-fixtures.js';

const LATE_EVENTS_MS = 100;
const OTHER_KEY = Buffer.from('a different server key').toString('base64');

async function open(options: ConnectOptions): Promise<SshConnection> {
  const connection = await SshConnection.open(options);
  onTestFinished(() => {
    connection.close();
  });
  return connection;
}

// An error event nobody listens to closes the app. Vitest fails the run when that happens here.
describe('SshConnection: servers that misbehave', () => {
  it.each([
    ['resets', (socket: Socket) => socket.resetAndDestroy()],
    ['hangs up', (socket: Socket) => socket.end()],
  ])('reports a server that %s before the handshake', async (_name, onConnect) => {
    const host = await startSilentServer(onConnect);

    await expect(open({ host, vault: EMPTY_VAULT_DATA })).rejects.toMatchObject({ code: 'UNREACHABLE' });
    await delay(LATE_EVENTS_MS);
  });

  it(
    'reports a server that never answers',
    async () => {
      const host = await startSilentServer(() => undefined);

      await expect(open({ host, vault: EMPTY_VAULT_DATA })).rejects.toMatchObject({ code: 'UNREACHABLE' });
      await delay(LATE_EVENTS_MS);
    },
    CONNECT_TIMEOUT_MS + 5_000,
  );

  it('keeps the connection when the file service breaks', async () => {
    const { host, knownHost } = await startBrokenSftpServer();
    const connection = await open({ host, vault: { keys: [], knownHosts: [knownHost] } });
    const sftp = await connection.openSftp();
    const closed = new Promise<void>((resolve) => {
      sftp.onClose(resolve);
    });

    await expect(sftp.homeDirectory()).rejects.toMatchObject({ code: 'SFTP_FAILED' });
    await closed;

    expect(connection.isClosed).toBe(false);
  });
});

describe('SshConnection: server identity', () => {
  it('sends no password to a server that is not trusted yet', async () => {
    const { host, receivedPasswords } = await startPasswordServer('server-secret');

    const attempt = open({ host, vault: EMPTY_VAULT_DATA });

    await expect(attempt).rejects.toBeInstanceOf(UntrustedHostKeyError);
    expect(receivedPasswords).toEqual([]);
  });

  it('sends no password when the server key has changed', async () => {
    const { host, knownHost, receivedPasswords } = await startPasswordServer('server-secret');
    const knownHosts = [{ ...knownHost, publicKey: OTHER_KEY }];

    const attempt = open({ host, vault: { keys: [], knownHosts } });

    await expect(attempt).rejects.toMatchObject({ reason: 'changed' });
    expect(receivedPasswords).toEqual([]);
  });

  it('connects after the user replaces a changed key', async () => {
    const { host, knownHost } = await startPasswordServer('server-secret');
    const oldVault = { ...EMPTY_VAULT_DATA, knownHosts: [{ ...knownHost, publicKey: OTHER_KEY }] };

    const vault = trustHost(knownHost)(oldVault);

    expect(vault.knownHosts).toEqual([knownHost]);
    expect((await open({ host, vault })).isClosed).toBe(false);
  });

  it('connects after the user accepts the key', async () => {
    const { host } = await startPasswordServer('server-secret');
    const problem: unknown = await open({ host, vault: EMPTY_VAULT_DATA }).catch((error: unknown) => error);
    if (!(problem instanceof UntrustedHostKeyError)) throw new Error('Expected an unknown host key');
    const vault = trustHost({ hostname: host.hostname, port: host.port, publicKey: problem.identity.publicKey })(
      EMPTY_VAULT_DATA,
    );

    const connection = await open({ host, vault });

    expect(connection.isClosed).toBe(false);
  });
});

describe('SshConnection: password asked as a question', () => {
  it('answers a single hidden question with the password', async () => {
    const { host, knownHost } = await startPromptServer({
      questions: [{ prompt: 'Password: ', echo: false }],
      answer: 'server-secret',
    });

    const connection = await open({ host, vault: { keys: [], knownHosts: [knownHost] } });

    expect(connection.isClosed).toBe(false);
  });

  it('does not send it when more than one thing is asked', async () => {
    const hidden = (prompt: string) => ({ prompt, echo: false });
    const server = await startPromptServer({
      questions: [hidden('Password: '), hidden('Code: ')],
      answer: 'server-secret',
    });

    const attempt = open({ host: server.host, vault: { keys: [], knownHosts: [server.knownHost] } });

    await expect(attempt).rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(server.answers).not.toContain('server-secret');
  });

  it('never sends the password as an answer to a visible question', async () => {
    const server = await startPromptServer({ questions: [{ prompt: 'Code: ', echo: true }], answer: 'server-secret' });

    const attempt = open({ host: server.host, vault: { keys: [], knownHosts: [server.knownHost] } });

    await expect(attempt).rejects.toMatchObject({ code: 'AUTHENTICATION_FAILED' });
    expect(server.answers).not.toContain('server-secret');
  });
});

describe('SshConnection: failures', () => {
  it('reports a wrong password', async () => {
    const { host, knownHost } = await startPasswordServer('another-password');

    await expect(open({ host, vault: { keys: [], knownHosts: [knownHost] } })).rejects.toMatchObject({
      code: 'AUTHENTICATION_FAILED',
    });
  });

  it('reports a missing SSH agent', async () => {
    const { host, knownHost } = await startPasswordServer('server-secret');
    const agentHost = { ...host, authentication: buildHost({ authentication: { type: 'agent' } }).authentication };

    await expect(open({ host: agentHost, vault: { keys: [], knownHosts: [knownHost] } })).rejects.toMatchObject({
      code: 'MISSING_CREDENTIALS',
    });
  });
});

describe.skipIf(!hasSshd)('SshConnection: against OpenSSH', () => {
  it('shows the same fingerprint as ssh-keygen', async () => {
    const { host, keys, expectedFingerprint } = await startSshd();

    await expect(open({ host, vault: { keys, knownHosts: [] } })).rejects.toMatchObject({
      identity: { fingerprint: expectedFingerprint },
    });
  });

  it('opens a terminal with a passphrase-protected key', async () => {
    const { host, keys, knownHost } = await startSshd();
    const connection = await open({ host, vault: { keys, knownHosts: [knownHost] } });
    const shell = await connection.openShell({ columns: 123, rows: 40 });
    let output = '';
    shell.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });

    shell.write('stty size; echo "sum=$((40+2))"; exit\n');
    await once(shell, 'close');

    expect(output).toContain('40 123');
    expect(output).toContain('sum=42');
  });

  it('reports a wrong passphrase', async () => {
    const { host, keys, knownHost } = await startSshd();
    const wrongKeys = keys.map((key) => ({ ...key, passphrase: 'wrong' }));

    await expect(open({ host, vault: { keys: wrongKeys, knownHosts: [knownHost] } })).rejects.toMatchObject({
      code: 'MISSING_CREDENTIALS',
    });
  });
});
