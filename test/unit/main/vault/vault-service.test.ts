import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { VaultCrypto } from '@main/vault/vault-crypto.js';
import { vaultFileSchema } from '@main/vault/vault-schema.js';
import { addHost, buildHost, createSandbox, NEW_PASSWORD, PASSWORD } from '@support/vault-fixtures.js';

describe('VaultService: create and unlock', () => {
  it('returns saved hosts after a restart with the right password', async () => {
    const sandbox = await createSandbox();
    const host = buildHost();
    const first = await sandbox.open();
    await first.create(PASSWORD);
    await first.update(addHost(host));

    const restarted = await sandbox.open();
    await restarted.unlock(PASSWORD);

    expect(restarted.read().hosts).toEqual([host]);
  });

  it('rejects a wrong password and stays locked', async () => {
    const sandbox = await createSandbox();
    await (await sandbox.open()).create(PASSWORD);
    const vault = await sandbox.open();

    await expect(vault.unlock('parola-master-gresita')).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });

    expect(vault.isUnlocked).toBe(false);
  });

  it('accepts the same accented password typed with combining characters', async () => {
    const sandbox = await createSandbox();
    await (await sandbox.open()).create(PASSWORD.normalize('NFC'));
    const vault = await sandbox.open();

    await vault.unlock(PASSWORD.normalize('NFD'));

    expect(vault.isUnlocked).toBe(true);
  });

  it('refuses short passwords', async () => {
    const vault = await (await createSandbox()).open();

    await expect(vault.create('scurta')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });
  });

  it('never overwrites an existing vault, even a damaged one', async () => {
    const sandbox = await createSandbox();
    await sandbox.writeRaw('{ damaged');
    const vault = await sandbox.open();

    await expect(vault.create(PASSWORD)).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });

    expect(await sandbox.readRaw()).toBe('{ damaged');
  });

  it('reports a missing vault', async () => {
    const vault = await (await createSandbox()).open();

    await expect(vault.unlock(PASSWORD)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('VaultService: what reaches the disk', () => {
  it('writes no host, user, password or recovery key in clear text', async () => {
    const sandbox = await createSandbox();
    const vault = await sandbox.open();
    const recoveryKey = await vault.create(PASSWORD);
    await vault.update(addHost(buildHost()));

    const raw = await sandbox.readRaw();

    for (const secret of ['192.0.2.10', 'deploy', 'server-secret', 'wms-prod', PASSWORD, recoveryKey]) {
      expect(raw).not.toContain(secret);
    }
  });

  it.skipIf(process.platform === 'win32')(
    'keeps files private to the owner and leaves no temporary files',
    async () => {
      const sandbox = await createSandbox();
      const vault = await sandbox.open();
      await vault.create(PASSWORD);
      await vault.update(addHost(buildHost()));

      const { mode } = await stat(join(sandbox.directory, 'main.vault.json'));

      expect(mode & 0o777).toBe(0o600);
      expect((await readdir(sandbox.directory)).sort()).toEqual(['backups', 'main.vault.json']);
    },
  );
});

describe('VaultService: tampering', () => {
  it.each([
    ['revision', 'CORRUPTED', { revision: 99 }],
    ['vault id', 'WRONG_PASSWORD', { vaultId: '4f0c9a52-7c55-4b0e-9d0e-0d7c0f0c2a11' }],
    ['format version', 'CORRUPTED', { version: 2 }],
  ])('detects a changed %s', async (_field, code, change) => {
    const sandbox = await createSandbox();
    await (await sandbox.open()).create(PASSWORD);
    await sandbox.tamper((file) => ({ ...file, ...change }));

    await expect((await sandbox.open()).unlock(PASSWORD)).rejects.toMatchObject({ code });
  });

  it('refuses password settings weakened below the minimum', async () => {
    const sandbox = await createSandbox();
    await (await sandbox.open()).create(PASSWORD);
    await sandbox.tamper(({ passwordSlot, ...file }) => ({
      ...file,
      passwordSlot: { ...passwordSlot, kdf: { ...passwordSlot.kdf, operations: 1 } },
    }));

    await expect((await sandbox.open()).unlock(PASSWORD)).rejects.toMatchObject({ code: 'CORRUPTED' });
  });

  it('detects contents replaced with an older version', async () => {
    const sandbox = await createSandbox();
    const vault = await sandbox.open();
    await vault.create(PASSWORD);
    const oldFile = vaultFileSchema.parse(JSON.parse(await sandbox.readRaw()));
    await vault.update(addHost(buildHost()));
    await sandbox.tamper((file) => ({ ...file, payload: oldFile.payload }));

    await expect((await sandbox.open()).unlock(PASSWORD)).rejects.toMatchObject({ code: 'CORRUPTED' });
  });
});

describe('VaultService: saving', () => {
  it('keeps every change when several are started at once', async () => {
    const vault = await (await createSandbox()).open();
    await vault.create(PASSWORD);

    await Promise.all(['a', 'b', 'c'].map((label) => vault.update(addHost(buildHost({ label })))));

    expect(vault.read().hosts.map((host) => host.label)).toEqual(['a', 'b', 'c']);
  });

  it('refuses to overwrite changes made by another copy of the app', async () => {
    const sandbox = await createSandbox();
    const first = await sandbox.open();
    await first.create(PASSWORD);
    const second = await sandbox.open();
    await second.unlock(PASSWORD);
    await second.update(addHost(buildHost()));

    await expect(first.update(addHost(buildHost()))).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it.each([
    ['an ssh option as hostname', { hostname: '-oProxyCommand=calc' }],
    ['a space in the username', { username: 'root -v' }],
    ['a missing folder', { folderId: '4f0c9a52-7c55-4b0e-9d0e-0d7c0f0c2a11' }],
  ])('rejects %s and keeps the vault unchanged', async (_case, overrides) => {
    const sandbox = await createSandbox();
    const vault = await sandbox.open();
    await vault.create(PASSWORD);
    const before = await sandbox.readRaw();

    await expect(vault.update(addHost(buildHost(overrides)))).rejects.toThrow();

    expect(vault.read().hosts).toEqual([]);
    expect(await sandbox.readRaw()).toBe(before);
  });

  it('erases the key of the data when it locks', async () => {
    const wipe = vi.spyOn(VaultCrypto.prototype, 'wipe');
    onTestFinished(() => {
      wipe.mockRestore();
    });
    const vault = await (await createSandbox()).open();
    await vault.create(PASSWORD);
    const key = vault.exportDataKey();
    wipe.mockClear();

    await vault.lock();

    const [bytes] = wipe.mock.lastCall ?? [];
    expect(wipe).toHaveBeenCalledOnce();
    expect(bytes).toHaveLength(32);
    expect(bytes?.every((byte) => byte === 0)).toBe(true);
    expect(key).not.toBe('');
  });

  it('finishes a save already in progress before locking', async () => {
    const sandbox = await createSandbox();
    const vault = await sandbox.open();
    await vault.create(PASSWORD);

    await Promise.all([vault.update(addHost(buildHost())), vault.lock()]);

    expect(() => vault.read()).toThrow('Vault is locked');
    await vault.unlock(PASSWORD);
    expect(vault.read().hosts).toHaveLength(1);
  });
});

describe('VaultService: recovery and password change', () => {
  it('refuses a short password there too, and changes nothing', async () => {
    const sandbox = await createSandbox();
    const vault = await sandbox.open();
    const recoveryKey = await vault.create(PASSWORD);
    const before = await sandbox.readRaw();

    await expect(vault.changePassword(PASSWORD, 'short')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });
    await expect(vault.recover(recoveryKey, 'short')).rejects.toMatchObject({ code: 'WEAK_PASSWORD' });

    expect(await sandbox.readRaw()).toBe(before);
  });

  it('does not change the password over a version saved by another copy of the app', async () => {
    const sandbox = await createSandbox();
    const first = await sandbox.open();
    await first.create(PASSWORD);
    const second = await sandbox.open();
    await second.unlock(PASSWORD);
    await second.update(addHost(buildHost()));

    await expect(first.changePassword(PASSWORD, NEW_PASSWORD)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('recovers the data, then retires the old password and the used key', async () => {
    const sandbox = await createSandbox();
    const host = buildHost();
    const vault = await sandbox.open();
    const oldKey = await vault.create(PASSWORD);
    await vault.update(addHost(host));

    const recovered = await sandbox.open();
    const newKey = await recovered.recover(oldKey.toLowerCase().replaceAll('-', ' '), NEW_PASSWORD);

    expect(recovered.read().hosts).toEqual([host]);
    expect(newKey).not.toBe(oldKey);
    const restarted = await sandbox.open();
    await expect(restarted.unlock(PASSWORD)).rejects.toMatchObject({ code: 'WRONG_PASSWORD' });
    await expect(restarted.recover(oldKey, PASSWORD)).rejects.toMatchObject({ code: 'WRONG_RECOVERY_KEY' });
    await restarted.unlock(NEW_PASSWORD);
    expect(restarted.isUnlocked).toBe(true);
  });

  it('rejects the recovery key of another vault', async () => {
    const otherKey = await (await (await createSandbox()).open()).create(PASSWORD);
    const sandbox = await createSandbox();
    await (await sandbox.open()).create(PASSWORD);

    await expect((await sandbox.open()).recover(otherKey, NEW_PASSWORD)).rejects.toMatchObject({
      code: 'WRONG_RECOVERY_KEY',
    });
  });

  it('needs the current password to set a new one', async () => {
    const vault = await (await createSandbox()).open();
    await vault.create(PASSWORD);

    await expect(vault.changePassword('nu-e-parola-buna', NEW_PASSWORD)).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
  });

  it('keeps the data and stays editable after a password change', async () => {
    const sandbox = await createSandbox();
    const vault = await sandbox.open();
    await vault.create(PASSWORD);
    await vault.update(addHost(buildHost({ label: 'before' })));
    await vault.changePassword(PASSWORD, NEW_PASSWORD);
    await vault.update(addHost(buildHost({ label: 'after' })));

    const restarted = await sandbox.open();
    await restarted.unlock(NEW_PASSWORD);

    expect(restarted.read().hosts.map((host) => host.label)).toEqual(['before', 'after']);
  });
});
