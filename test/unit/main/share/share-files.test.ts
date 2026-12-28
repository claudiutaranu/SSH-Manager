import { readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { ImportSession } from '@main/import/import-session.js';
import { KeyCatalog } from '@main/inventory/key-catalog.js';
import { ShareFiles } from '@main/share/share-files.js';
import { VaultCrypto } from '@main/vault/vault-crypto.js';
import { addHost, buildHost, createSandbox, PASSWORD } from '@support/vault-fixtures.js';

const FILE_PASSWORD = 'parola-pentru-colegi';
const HOST = buildHost({ label: 'web-1' });
const SELECTION = { hostIds: [HOST.id], includesSecrets: true, password: FILE_PASSWORD };

async function setUp() {
  const { directory, open } = await createSandbox();
  const vault = await open();
  await vault.create(PASSWORD);
  await vault.update(addHost(HOST));
  const path = join(directory, 'team.sshshare');
  const prompts = {
    chooseShareLocation: vi.fn(() => Promise.resolve<string | null>(path)),
    chooseShareFile: vi.fn(() => Promise.resolve<string | null>(path)),
  };
  const imports = new ImportSession({ vault, catalog: new KeyCatalog() });
  const shares = new ShareFiles({ vault, crypto: await VaultCrypto.load(), prompts, imports });
  return { directory, path, prompts, shares };
}

describe('ShareFiles', () => {
  it('saves a file for this user only, which a colleague can open', async () => {
    const { path, shares } = await setUp();

    expect(await shares.save(SELECTION)).toBe(true);
    expect(await shares.choose()).toBe('team.sshshare');
    const { hosts } = await shares.open(FILE_PASSWORD);

    expect(hosts).toMatchObject([{ label: 'web-1', status: 'present' }]);
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600);
  });

  it('writes nothing when no place was chosen', async () => {
    const { directory, prompts, shares } = await setUp();
    prompts.chooseShareLocation.mockResolvedValueOnce(null);

    expect(await shares.save(SELECTION)).toBe(false);
    expect((await readdir(directory)).filter((name) => name.endsWith('.sshshare'))).toEqual([]);
  });

  it('opens only a file that the user chose in the system window', async () => {
    const { prompts, shares } = await setUp();
    await shares.save(SELECTION);

    await expect(shares.open(FILE_PASSWORD)).rejects.toMatchObject({ code: 'SHARE_NOT_CHOSEN' });
    await shares.choose();
    prompts.chooseShareFile.mockResolvedValueOnce(null);
    expect(await shares.choose()).toBeNull();
    await expect(shares.open(FILE_PASSWORD)).rejects.toMatchObject({ code: 'SHARE_NOT_CHOSEN' });
  });

  it('explains a wrong password and a file of another kind', async () => {
    const { path, shares } = await setUp();
    await shares.save(SELECTION);
    await shares.choose();

    await expect(shares.open('another-password')).rejects.toMatchObject({ code: 'SHARE_WRONG_PASSWORD' });
    await writeFile(path, '{"format":"something else"}');
    await expect(shares.open(FILE_PASSWORD)).rejects.toMatchObject({ code: 'SHARE_INVALID' });
  });
});
