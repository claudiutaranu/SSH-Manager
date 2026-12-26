import { once } from 'node:events';

import { describe, expect, it, onTestFinished } from 'vitest';

import { trustHost } from '../src/main/ssh/host-trust.js';
import { SshConnection, type ConnectOptions } from '../src/main/ssh/ssh-connection.js';
import { UnknownHostKeyError } from '../src/main/ssh/ssh-errors.js';
import { EMPTY_VAULT_DATA } from '../src/main/vault/vault-schema.js';
import { hasSshd, startPasswordServer, startSshd } from './ssh-fixtures.js';
import { buildHost } from './vault-fixtures.js';

const OTHER_KEY = Buffer.from('a different server key').toString('base64');

async function open(options: ConnectOptions): Promise<SshConnection> {
  const connection = await SshConnection.open(options);
  onTestFinished(() => { connection.close(); });
  return connection;
}

describe('SshConnection: server identity', () => {
  it('sends no password to a server that is not trusted yet', async () => {
    const { host, receivedPasswords } = await startPasswordServer('server-secret');

    const attempt = open({ host, vault: EMPTY_VAULT_DATA });

    await expect(attempt).rejects.toBeInstanceOf(UnknownHostKeyError);
    expect(receivedPasswords).toEqual([]);
  });

  it('sends no password when the server key has changed', async () => {
    const { host, knownHost, receivedPasswords } = await startPasswordServer('server-secret');
    const knownHosts = [{ ...knownHost, publicKey: OTHER_KEY }];

    const attempt = open({ host, vault: { keys: [], knownHosts } });

    await expect(attempt).rejects.toMatchObject({ code: 'HOST_KEY_CHANGED' });
    expect(receivedPasswords).toEqual([]);
  });

  it('connects after the user accepts the key', async () => {
    const { host } = await startPasswordServer('server-secret');
    const problem: unknown = await open({ host, vault: EMPTY_VAULT_DATA }).catch((error: unknown) => error);
    if (!(problem instanceof UnknownHostKeyError)) throw new Error('Expected an unknown host key');
    const vault = trustHost({ hostname: host.hostname, port: host.port, publicKey: problem.publicKey })(EMPTY_VAULT_DATA);

    const connection = await open({ host, vault });

    expect(connection.isClosed).toBe(false);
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
      fingerprint: expectedFingerprint,
    });
  });

  it('opens a terminal with a passphrase-protected key', async () => {
    const { host, keys, knownHost } = await startSshd();
    const connection = await open({ host, vault: { keys, knownHosts: [knownHost] } });
    const shell = await connection.openShell({ columns: 123, rows: 40 });
    let output = '';
    shell.on('data', (chunk: Buffer) => { output += chunk.toString(); });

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
