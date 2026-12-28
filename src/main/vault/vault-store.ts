import { randomUUID } from 'node:crypto';
import { chmod, copyFile, mkdir, open, readdir, readFile, rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { VaultError } from './vault-errors.js';
import { vaultFileSchema, type VaultFile } from './vault-schema.js';

export type VaultStoreOptions = { filePath: string; backupDirectory: string; maxBackups: number };

const OWNER_ONLY_FILE = 0o600;
const OWNER_ONLY_DIRECTORY = 0o700;
const BACKUP_PATTERN = /^vault-\d{15}-r\d+\.vault\.json$/;
const TIMESTAMP_DIGITS = 15;

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

/** Owns the vault file on disk: atomic replacement and rotating backups. Sees only ciphertext. */
export class VaultStore {
  private readonly options: VaultStoreOptions;

  constructor(options: VaultStoreOptions) {
    this.options = options;
  }

  async exists(): Promise<boolean> {
    try {
      await this.read();
      return true;
    } catch (error) {
      if (error instanceof VaultError && error.code === 'NOT_FOUND') return false;
      // A damaged vault still exists; treating it as missing would let it be overwritten.
      if (error instanceof VaultError && error.code === 'CORRUPTED') return true;
      throw error;
    }
  }

  async read(): Promise<VaultFile> {
    return this.parse(this.options.filePath);
  }

  /** Backs up the current file, then replaces it in one step so a crash cannot truncate it. */
  async write(file: VaultFile): Promise<void> {
    const { filePath } = this.options;
    await mkdir(dirname(filePath), { recursive: true, mode: OWNER_ONLY_DIRECTORY });
    await this.backUpCurrent();

    const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
    try {
      const handle = await open(temporaryPath, 'wx', OWNER_ONLY_FILE);
      try {
        await handle.writeFile(JSON.stringify(file));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temporaryPath, filePath);
    } finally {
      await rm(temporaryPath, { force: true });
    }
  }

  /** Newest first. */
  async listBackups(): Promise<readonly string[]> {
    try {
      const names = await readdir(this.options.backupDirectory);
      return names
        .filter((name) => BACKUP_PATTERN.test(name))
        .sort()
        .reverse();
    } catch (error) {
      if (isMissingFile(error)) return [];
      throw error;
    }
  }

  private async backUpCurrent(): Promise<void> {
    const { filePath, backupDirectory, maxBackups } = this.options;
    if (!(await this.exists())) return;

    const revision = await this.readRevision();
    await mkdir(backupDirectory, { recursive: true, mode: OWNER_ONLY_DIRECTORY });
    const timestamp = String(await this.nextTimestamp()).padStart(TIMESTAMP_DIGITS, '0');
    const backupPath = join(backupDirectory, `vault-${timestamp}-r${revision}.vault.json`);
    await copyFile(filePath, backupPath);
    // A copy takes over the permissions of the original, which someone may have loosened.
    await chmod(backupPath, OWNER_ONLY_FILE);

    const expired = (await this.listBackups()).slice(maxBackups);
    await Promise.all(expired.map((name) => rm(join(backupDirectory, name), { force: true })));
  }

  /** Always the newest, also after the clock of the computer was ahead for a while. */
  private async nextTimestamp(): Promise<number> {
    const [newest = ''] = await this.listBackups();
    return Math.max(Date.now(), Number(newest.split('-')[1] ?? 0) + 1);
  }

  /** Revision 0 marks a backup of a damaged file, kept in case it can still be salvaged. */
  private async readRevision(): Promise<number> {
    try {
      return (await this.read()).revision;
    } catch (error) {
      if (error instanceof VaultError && error.code === 'CORRUPTED') return 0;
      throw error;
    }
  }

  private async parse(path: string): Promise<VaultFile> {
    let text: string;
    try {
      text = await readFile(path, 'utf8');
    } catch (error) {
      if (isMissingFile(error)) throw new VaultError('NOT_FOUND', `No vault at ${path}`, { cause: error });
      throw error;
    }
    try {
      return vaultFileSchema.parse(JSON.parse(text));
    } catch (error) {
      throw new VaultError('CORRUPTED', `Vault file ${path} is not readable`, { cause: error });
    }
  }
}
