import { describe, expect, it } from 'vitest';

import type { ConnectionStep } from '@shared/ipc-contract.js';
import { SshConnection, type ConnectOptions } from '@main/ssh/ssh-connection.js';
import { EMPTY_VAULT_DATA } from '@main/vault/vault-schema.js';
import { hasSshd, startPasswordServer, startSilentServer, startSshd } from '../support/ssh-fixtures.js';
import { buildHost } from '../support/vault-fixtures.js';

async function logOf(options: ConnectOptions): Promise<ConnectionStep[]> {
  const steps: ConnectionStep[] = [];
  const onStep = (step: ConnectionStep): void => {
    steps.push(step);
  };
  const connection = await SshConnection.open({ ...options, onStep }).catch(() => null);
  connection?.close();
  return steps;
}

const failuresIn = (steps: ConnectionStep[]): string[] =>
  steps.filter(({ status }) => status === 'failed').map(({ text }) => text);

describe('connection log', () => {
  it('explains a wrong password without writing it down', async () => {
    const { host, knownHost } = await startPasswordServer('right');
    const authentication = { type: 'password' as const, password: 'wrong-secret' };

    const steps = await logOf({ host: { ...host, authentication }, vault: { keys: [], knownHosts: [knownHost] } });

    expect(failuresIn(steps)).toEqual([expect.stringContaining(`Wrong password for ${host.username}`)]);
    expect(JSON.stringify(steps)).not.toContain('wrong-secret');
  });

  it('explains a port where nothing listens, and one that is not SSH', async () => {
    const vault = EMPTY_VAULT_DATA;
    const notSsh = await startSilentServer((socket) => socket.end());
    const closedPort = buildHost({ hostname: '127.0.0.1', port: 1 });

    expect(failuresIn(await logOf({ host: closedPort, vault }))).toEqual([
      expect.stringContaining('nothing listens on this port'),
    ]);
    expect(failuresIn(await logOf({ host: notSsh, vault }))).toEqual([expect.stringContaining('not as an SSH server')]);
  });

  it('does not call an unknown server key a failure', async () => {
    const { host } = await startPasswordServer('right');

    expect(failuresIn(await logOf({ host, vault: EMPTY_VAULT_DATA }))).toEqual([]);
  });

  it.skipIf(!hasSshd)('explains refused keys and passwords of a real server', async () => {
    const { host, keys, knownHost } = await startSshd();
    const vault = { keys, knownHosts: [knownHost] };
    const password = { type: 'password' as const, password: 'secret' };

    const accepted = await logOf({ host, vault });
    const refusedUser = await logOf({ host: { ...host, username: 'nobody-here' }, vault });
    const refusedPassword = await logOf({ host: { ...host, authentication: password }, vault });

    expect(accepted.at(-1)).toMatchObject({ status: 'done', text: 'Logged in' });
    expect(failuresIn(refusedUser)).toEqual([expect.stringContaining('authorized_keys')]);
    expect(failuresIn(refusedPassword)).toHaveLength(1);
  });
});
