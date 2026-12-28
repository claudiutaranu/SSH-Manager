import { chmod, mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { VaultStore } from '@main/vault/vault-store.js';
import { createSandbox, PASSWORD, type VaultSandbox } from '@support/vault-fixtures.js';

function openStore({ directory }: VaultSandbox): VaultStore {
  return new VaultStore({
    filePath: join(directory, 'main.vault.json'),
    backupDirectory: join(directory, 'backups'),
    maxBackups: 3,
  });
}

async function setUp(): Promise<{ sandbox: VaultSandbox; store: VaultStore }> {
  const sandbox = await createSandbox();
  await (await sandbox.open()).create(PASSWORD);
  return { sandbox, store: openStore(sandbox) };
}

describe('VaultStore', () => {
  it('knows a missing vault from a damaged one, which must never be written over by a new one', async () => {
    const empty = openStore(await createSandbox());
    expect(await empty.exists()).toBe(false);
    expect(await empty.listBackups()).toEqual([]);

    const { sandbox, store } = await setUp();
    await sandbox.writeRaw('{ half a file');
    expect(await store.exists()).toBe(true);
    await expect(store.read()).rejects.toMatchObject({ code: 'CORRUPTED' });
  });

  it('keeps the last versions, and a copy of a damaged file too', async () => {
    const { sandbox, store } = await setUp();
    const file = await store.read();
    for (let revision = 2; revision < 8; revision += 1) await store.write({ ...file, revision });

    const backups = await store.listBackups();
    expect(backups).toHaveLength(3);
    expect(backups[0]).toMatch(/-r6\.vault\.json$/);

    await sandbox.writeRaw('{ half a file');
    await store.write(file);
    expect((await store.listBackups())[0]).toMatch(/-r0\.vault\.json$/);
  });

  it('leaves the vault as it was when a new version cannot be written', async () => {
    const { sandbox, store } = await setUp();
    const before = await sandbox.readRaw();
    const file = await store.read();
    // A folder in the place of the file makes the last step fail, also for an administrator.
    const blocked = join(sandbox.directory, 'blocked');
    await mkdir(join(blocked, 'inside'), { recursive: true });
    const other = new VaultStore({ filePath: blocked, backupDirectory: join(sandbox.directory, 'b'), maxBackups: 1 });

    await expect(other.write(file)).rejects.toThrow();

    expect(await sandbox.readRaw()).toBe(before);
    expect((await readdir(sandbox.directory)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('keeps its files from other users of the computer', async () => {
    const { sandbox, store } = await setUp();
    await chmod(join(sandbox.directory, 'main.vault.json'), 0o644);

    await store.write(await store.read());

    const modeOf = async (path: string): Promise<number> => (await stat(join(sandbox.directory, path))).mode & 0o777;
    const [backup = ''] = await store.listBackups();
    expect(await modeOf('main.vault.json')).toBe(0o600);
    expect(await modeOf('backups')).toBe(0o700);
    expect(await modeOf(join('backups', backup))).toBe(0o600);
  });

  it('keeps new backups after the clock of the computer was ahead', async () => {
    const { store } = await setUp();
    const file = await store.read();
    const now = Date.now();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.useFakeTimers({ toFake: ['Date'], now: now + 365 * 24 * 60 * 60 * 1000 });
    for (let revision = 2; revision < 6; revision += 1) await store.write({ ...file, revision });
    vi.setSystemTime(now);

    for (let revision = 6; revision < 10; revision += 1) await store.write({ ...file, revision });

    const revisions = (await store.listBackups()).map((name) => /-r(\d+)/.exec(name)?.[1]);
    expect(revisions).toEqual(['8', '7', '6']);
  });
});
