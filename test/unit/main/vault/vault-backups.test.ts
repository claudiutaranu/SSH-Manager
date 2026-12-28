import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { addHost, buildHost, createSandbox, PASSWORD } from '@support/vault-fixtures.js';

describe('backups of the vault', () => {
  it('opens a backup that was copied over the vault by hand', async () => {
    const sandbox = await createSandbox();
    const vault = await sandbox.open();
    await vault.create(PASSWORD);
    await vault.update(addHost(buildHost({ label: 'keep' })));
    await vault.update((data) => ({ ...data, hosts: [] }));
    const [newest = ''] = await sandbox.listBackups();

    await sandbox.writeRaw(await readFile(join(sandbox.directory, 'backups', newest), 'utf8'));

    const restarted = await sandbox.open();
    await restarted.unlock(PASSWORD);
    expect(restarted.read().hosts.map((host) => host.label)).toEqual(['keep']);
  });

  it('keeps only the configured number of backups', async () => {
    const sandbox = await createSandbox(2);
    const vault = await sandbox.open();
    await vault.create(PASSWORD);

    for (const label of ['a', 'b', 'c', 'd']) await vault.update(addHost(buildHost({ label })));

    expect(await sandbox.listBackups()).toHaveLength(2);
  });
});
