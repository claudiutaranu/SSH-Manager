import { readFile, rm, writeFile } from 'node:fs/promises';

import { z } from 'zod';

import type { TouchIdStatus } from '@shared/ipc-contract.js';
import { AppError } from '../app-error.js';
import type { VaultService } from './vault-service.js';

/** What the operating system offers. Kept apart so the rules below can be tested anywhere. */
export type DeviceSecurity = {
  isAvailable: () => Promise<boolean>;
  /** Rejects when the user cancels or is not recognized. */
  confirmUser: (reason: string) => Promise<void>;
  /** Encrypts with a key that the system keeps for this app only. */
  protect: (text: string) => Promise<string>;
  reveal: (protectedText: string) => Promise<string>;
  /** Changes every time the computer starts. */
  bootSession: () => Promise<string>;
};

type Dependencies = {
  vault: Pick<VaultService, 'exportDataKey' | 'unlockWithDataKey'>;
  device: DeviceSecurity;
  filePath: string;
};

const savedSchema = z.strictObject({
  /** Null while the password is needed first. */
  key: z.strictObject({ protectedKey: z.string(), bootSession: z.string() }).nullable(),
});
const protectedSchema = z.strictObject({ dataKey: z.string(), bootSession: z.string() });
type Saved = z.infer<typeof savedSchema>;

const OWNER_ONLY = 0o600;

/**
 * Opens the vault with a fingerprint. The vault's own data key is kept on disk, encrypted by the
 * system keychain. It stops working when the computer restarts: then the master password is needed.
 */
export class QuickUnlock {
  private readonly dependencies: Dependencies;

  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
  }

  async status(): Promise<TouchIdStatus> {
    if (!(await this.dependencies.device.isAvailable())) {
      return { isAvailable: false, isEnabled: false, isReady: false };
    }
    const saved = await this.read();
    return { isAvailable: true, isEnabled: saved !== null, isReady: (await this.usableKey(saved)) !== null };
  }

  async enable(): Promise<void> {
    if (!(await this.dependencies.device.isAvailable())) {
      throw new AppError('TOUCH_ID_UNAVAILABLE', 'This computer has no fingerprint reader');
    }
    await this.confirm('turn on unlocking with Touch ID');
    await this.saveKey();
  }

  async disable(): Promise<void> {
    await rm(this.dependencies.filePath, { force: true });
  }

  /** Called whenever the vault was opened another way, or its key has changed. Never fails: the vault is open. */
  async refresh(): Promise<void> {
    if ((await this.read()) === null) return;
    try {
      await this.saveKey();
    } catch {
      await this.forgetKey();
    }
  }

  async unlock(): Promise<void> {
    const { vault, device } = this.dependencies;
    const protectedKey = await this.usableKey(await this.read());
    if (protectedKey === null) {
      throw new AppError('TOUCH_ID_NEEDS_PASSWORD', 'No key was saved since the computer started');
    }
    await this.confirm('unlock your servers');
    try {
      const { dataKey, bootSession } = protectedSchema.parse(JSON.parse(await device.reveal(protectedKey)));
      if (bootSession !== (await device.bootSession())) throw new Error('Saved before the computer restarted');
      await vault.unlockWithDataKey(dataKey);
    } catch (error) {
      // For example after a backup was restored: the key belongs to another version of the vault.
      await this.forgetKey();
      throw new AppError('TOUCH_ID_NEEDS_PASSWORD', 'The saved key does not open this vault', { cause: error });
    }
  }

  private async confirm(reason: string): Promise<void> {
    try {
      await this.dependencies.device.confirmUser(reason);
    } catch (error) {
      throw new AppError('TOUCH_ID_REFUSED', 'Not confirmed with a fingerprint', { cause: error });
    }
  }

  private async saveKey(): Promise<void> {
    const { vault, device } = this.dependencies;
    const bootSession = await device.bootSession();
    // Also inside the protected part, where nobody can change it to keep an old key working.
    const protectedKey = await device.protect(JSON.stringify({ dataKey: vault.exportDataKey(), bootSession }));
    await this.write({ key: { protectedKey, bootSession } });
  }

  /** Touch ID stays turned on, and works again after the password was typed. */
  private async forgetKey(): Promise<void> {
    try {
      await this.write({ key: null });
    } catch {
      // The disk may be full. Without the file Touch ID is off, which is better than an old key.
      await rm(this.dependencies.filePath, { force: true }).catch(() => undefined);
    }
  }

  private async usableKey(saved: Saved | null): Promise<string | null> {
    if (!saved?.key) return null;
    return saved.key.bootSession === (await this.dependencies.device.bootSession()) ? saved.key.protectedKey : null;
  }

  /** Null when it is turned off. A damaged file counts as off: the password always works. */
  private async read(): Promise<Saved | null> {
    try {
      return savedSchema.parse(JSON.parse(await readFile(this.dependencies.filePath, 'utf8')));
    } catch {
      return null;
    }
  }

  private write(saved: Saved): Promise<void> {
    return writeFile(this.dependencies.filePath, JSON.stringify(saved), { mode: OWNER_ONLY });
  }
}
