import { randomUUID } from 'node:crypto';

import { describe, expect, it, onTestFinished } from 'vitest';

import { Connector } from '@main/sessions/connector.js';
import { SessionManager } from '@main/sessions/session-manager.js';
import type { VaultService } from '@main/vault/vault-service.js';
import type { ConnectionStep } from '@shared/ipc-contract.js';
import { hasSshd, startSshd, type SshSandbox } from '@support/ssh-fixtures.js';
import { addHost, createSandbox, PASSWORD } from '@support/vault-fixtures.js';

type Setup = SshSandbox & { connector: Connector; vault: VaultService; steps: ConnectionStep[] };

async function setUp(): Promise<Setup> {
  const server = await startSshd();
  const { open } = await createSandbox();
  const vault = await open();
  await vault.create(PASSWORD);
  await vault.update((data) => addHost(server.host)({ ...data, keys: server.keys }));
  const sessions = new SessionManager({ onData: () => undefined, onClosed: () => undefined });
  onTestFinished(() => {
    sessions.closeAll();
  });
  const steps: ConnectionStep[] = [];
  const connector = new Connector({
    vault,
    sessions,
    agentSocket: () => undefined,
    reportStep: (_hostId, step) => steps.push(step),
  });
  return { ...server, connector, vault, steps };
}

describe.skipIf(!hasSshd)('Connector', () => {
  it('asks about a server it does not know, and remembers the answer', async () => {
    const { connector, vault, host, expectedFingerprint } = await setUp();

    const first = await connector.connect(host.id);
    expect(first).toEqual({ status: 'untrusted', reason: 'unknown', fingerprint: expectedFingerprint });
    expect(vault.read().knownHosts).toEqual([]);

    await connector.trust(host.id, expectedFingerprint);
    expect(await connector.connect(host.id)).toMatchObject({ status: 'connected' });
  });

  it('trusts only the key that the server presented', async () => {
    const { connector, vault, host, expectedFingerprint } = await setUp();

    await expect(connector.trust(host.id, expectedFingerprint)).rejects.toMatchObject({ code: 'HOST_NOT_FOUND' });
    await connector.connect(host.id);
    await expect(connector.trust(host.id, 'SHA256:other')).rejects.toMatchObject({ code: 'HOST_NOT_FOUND' });

    expect(vault.read().knownHosts).toEqual([]);
  });

  it('does not move the trust when the host was edited while the question was open', async () => {
    const { connector, vault, host, expectedFingerprint } = await setUp();
    await connector.connect(host.id);
    await vault.update((data) => ({
      ...data,
      hosts: data.hosts.map((saved) => ({ ...saved, hostname: 'elsewhere.example' })),
    }));

    await connector.trust(host.id, expectedFingerprint);

    expect(vault.read().knownHosts).toMatchObject([{ hostname: host.hostname, port: host.port }]);
  });

  it('warns when the key of a known server changed', async () => {
    const { connector, vault, host, knownHost } = await setUp();
    const other = await startSshd();
    await vault.update((data) => ({ ...data, knownHosts: [{ ...knownHost, publicKey: other.knownHost.publicKey }] }));

    expect(await connector.connect(host.id)).toMatchObject({ status: 'untrusted', reason: 'changed' });
  });

  it('reports the steps of a login, without any secret', async () => {
    const { connector, vault, host, keys, knownHost, steps } = await setUp();
    await vault.update((data) => ({ ...data, knownHosts: [knownHost] }));

    await connector.connect(host.id);

    expect(steps.length).toBeGreaterThan(1);
    const log = JSON.stringify(steps);
    expect(log).not.toContain('PRIVATE KEY');
    expect(log).not.toContain(keys[0]?.passphrase);
  });

  it('says so when the host is gone', async () => {
    const { connector } = await setUp();

    await expect(connector.connect(randomUUID())).rejects.toMatchObject({ code: 'HOST_NOT_FOUND' });
  });
});
