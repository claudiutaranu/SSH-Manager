import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { QuickUnlock, type DeviceSecurity } from '@main/vault/quick-unlock.js';
import type { VaultService } from '@main/vault/vault-service.js';
import { createSandbox, NEW_PASSWORD, PASSWORD } from '@support/vault-fixtures.js';

type FakeDevice = DeviceSecurity & { restart: () => void; refuseFinger: () => void; breakKeychain: () => void };

/** Stands in for a Mac: reversing the text is enough to see whether it was protected at all. */
function createDevice(): FakeDevice {
  let session = 1;
  let isRecognized = true;
  let hasKeychain = true;
  const reverse = (text: string): string => Array.from(text).reverse().join('');
  return {
    isAvailable: () => Promise.resolve(true),
    confirmUser: () => (isRecognized ? Promise.resolve() : Promise.reject(new Error('cancelled'))),
    protect: (text) => (hasKeychain ? Promise.resolve(reverse(text)) : Promise.reject(new Error('denied'))),
    reveal: (text) => Promise.resolve(reverse(text)),
    bootSession: () => Promise.resolve(`boot-${session}`),
    restart: () => {
      session += 1;
    },
    refuseFinger: () => {
      isRecognized = false;
    },
    breakKeychain: () => {
      hasKeychain = false;
    },
  };
}

type Sandbox = { vault: VaultService; device: FakeDevice; quickUnlock: QuickUnlock; filePath: string };

async function setUp(): Promise<Sandbox> {
  const { open, directory } = await createSandbox();
  const vault = await open();
  await vault.create(PASSWORD);
  const device = createDevice();
  const filePath = join(directory, 'touch-id.json');
  return { vault, device, quickUnlock: new QuickUnlock({ vault, device, filePath }), filePath };
}

describe('QuickUnlock', () => {
  it('opens the vault once it was turned on, and never writes the key in the clear', async () => {
    const { vault, quickUnlock, filePath } = await setUp();
    await quickUnlock.enable();
    const key = vault.exportDataKey();
    await vault.lock();

    await quickUnlock.unlock();

    expect(vault.isUnlocked).toBe(true);
    expect(await readFile(filePath, 'utf8')).not.toContain(key);
  });

  it('is off until the user turns it on, and off again afterwards', async () => {
    const { vault, quickUnlock } = await setUp();
    await quickUnlock.refresh();
    expect(await quickUnlock.status()).toEqual({ isAvailable: true, isEnabled: false, isReady: false });
    await quickUnlock.enable();
    await quickUnlock.disable();
    await vault.lock();

    await expect(quickUnlock.unlock()).rejects.toMatchObject({ code: 'TOUCH_ID_NEEDS_PASSWORD' });
  });

  it('stays locked without the right finger', async () => {
    const { vault, device, quickUnlock } = await setUp();
    await quickUnlock.enable();
    await vault.lock();
    device.refuseFinger();

    await expect(quickUnlock.unlock()).rejects.toMatchObject({ code: 'TOUCH_ID_REFUSED' });
    expect(vault.isUnlocked).toBe(false);
  });

  it('asks for the password after a restart, and works again after it', async () => {
    const { vault, device, quickUnlock } = await setUp();
    await quickUnlock.enable();
    await vault.lock();
    device.restart();

    expect(await quickUnlock.status()).toMatchObject({ isEnabled: true, isReady: false });
    await expect(quickUnlock.unlock()).rejects.toMatchObject({ code: 'TOUCH_ID_NEEDS_PASSWORD' });

    await vault.unlock(PASSWORD);
    await quickUnlock.refresh();
    expect(await quickUnlock.status()).toMatchObject({ isReady: true });
  });

  it('works after a password change', async () => {
    const { vault, quickUnlock } = await setUp();
    await quickUnlock.enable();
    await vault.changePassword(PASSWORD, NEW_PASSWORD);
    await quickUnlock.refresh();
    await vault.lock();

    await quickUnlock.unlock();

    expect(vault.isUnlocked).toBe(true);
  });

  it('does not turn a keychain problem into a failed unlock', async () => {
    const { device, quickUnlock } = await setUp();
    await quickUnlock.enable();
    device.breakKeychain();

    await quickUnlock.refresh();

    expect(await quickUnlock.status()).toMatchObject({ isEnabled: true, isReady: false });
  });

  it('keeps asking after a restart, also when someone edits its file', async () => {
    const { vault, device, quickUnlock, filePath } = await setUp();
    await quickUnlock.enable();
    await vault.lock();
    device.restart();
    await writeFile(filePath, (await readFile(filePath, 'utf8')).replace('boot-1', 'boot-2'));

    await expect(quickUnlock.unlock()).rejects.toMatchObject({ code: 'TOUCH_ID_NEEDS_PASSWORD' });
    expect(vault.isUnlocked).toBe(false);
  });

  it('never fails for its own file, because that would hide a new recovery key', async () => {
    const { device, quickUnlock, filePath } = await setUp();
    await quickUnlock.enable();
    // A folder that holds something can be neither written nor removed like a file.
    device.protect = async () => {
      await rm(filePath);
      await mkdir(join(filePath, 'inside'), { recursive: true });
      return 'protected';
    };

    await expect(quickUnlock.refresh()).resolves.toBeUndefined();
  });

  it('cannot be turned on without a fingerprint', async () => {
    const { device, quickUnlock } = await setUp();
    device.refuseFinger();

    await expect(quickUnlock.enable()).rejects.toMatchObject({ code: 'TOUCH_ID_REFUSED' });

    expect(await quickUnlock.status()).toMatchObject({ isEnabled: false });
  });

  it.skipIf(process.platform === 'win32')('keeps its file from other users of the computer', async () => {
    const { quickUnlock, filePath } = await setUp();
    await quickUnlock.enable();

    expect((await stat(filePath)).mode & 0o777).toBe(0o600);
  });

  it('forgets a key that no longer opens the vault', async () => {
    const { vault, quickUnlock, filePath } = await setUp();
    await quickUnlock.enable();
    await vault.changePassword(PASSWORD, NEW_PASSWORD);
    await vault.lock();

    await expect(quickUnlock.unlock()).rejects.toMatchObject({ code: 'TOUCH_ID_NEEDS_PASSWORD' });

    expect(JSON.parse(await readFile(filePath, 'utf8'))).toEqual({ key: null });
  });
});
