import { describe, expect, it } from 'vitest';

import { ImportSession } from '@main/import/import-session.js';
import type { ImportSource } from '@main/import/import-source.js';
import { KeyCatalog } from '@main/inventory/key-catalog.js';
import type { VaultService } from '@main/vault/vault-service.js';
import type { ImportSelection } from '@shared/ipc-contract.js';
import { createSandbox, PASSWORD } from '@support/vault-fixtures.js';

const SOURCE: ImportSource = {
  hosts: [
    {
      id: 'host-0',
      label: 'web-1',
      hostname: '192.0.2.1',
      port: 22,
      username: 'deploy',
      password: 'imported-secret',
      group: 'Shop',
      keyId: null,
      hasProxy: false,
    },
  ],
  keys: [],
};
const EVERYTHING: ImportSelection = { hostIds: ['host-0'], keyIds: [], groups: ['Shop'], defaultUsername: '' };

async function setUp(): Promise<{ imports: ImportSession; vault: VaultService }> {
  const vault = await (await createSandbox()).open();
  await vault.create(PASSWORD);
  return { imports: new ImportSession({ vault, catalog: new KeyCatalog() }), vault };
}

describe('ImportSession', () => {
  it('shows what is inside without its passwords, then adds what was chosen', async () => {
    const { imports, vault } = await setUp();

    const preview = imports.open(SOURCE);
    expect(JSON.stringify(preview)).not.toContain('imported-secret');
    expect(vault.read().hosts).toEqual([]);

    expect(await imports.apply(EVERYTHING)).toEqual({ hosts: 1, keys: 0, groups: 1 });
    expect(vault.read().hosts).toMatchObject([{ label: 'web-1' }]);
  });

  it('forgets the export once it was used, or cancelled', async () => {
    const { imports } = await setUp();
    const expired = { code: 'IMPORT_EXPIRED' };

    await expect(imports.apply(EVERYTHING)).rejects.toMatchObject(expired);
    imports.open(SOURCE);
    await imports.apply(EVERYTHING);
    await expect(imports.apply(EVERYTHING)).rejects.toMatchObject(expired);
    imports.open(SOURCE);
    imports.clear();
    await expect(imports.apply(EVERYTHING)).rejects.toMatchObject(expired);
  });

  it('opens nothing while the vault is locked, and drops what was open before', async () => {
    const { imports, vault } = await setUp();
    imports.open(SOURCE);
    await vault.lock();

    expect(() => imports.open(SOURCE)).toThrow(expect.objectContaining({ code: 'LOCKED' }));

    await vault.unlock(PASSWORD);
    await expect(imports.apply(EVERYTHING)).rejects.toMatchObject({ code: 'IMPORT_EXPIRED' });
  });
});
