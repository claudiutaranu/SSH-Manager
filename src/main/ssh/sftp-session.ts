import { randomUUID } from 'node:crypto';
import { link, rename, rm, stat } from 'node:fs/promises';

import type { FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2';

import { SshError } from './ssh-errors.js';

export type RemoteEntryType = 'directory' | 'file' | 'link' | 'other';

export type RemoteEntry = {
  name: string;
  type: RemoteEntryType;
  size: number;
  modifiedAt: Date;
  permissions: number;
};

export type TransferProgress = { transferred: number; total: number };

export type TransferOptions = {
  from: string;
  to: string;
  overwrite?: boolean;
  onProgress?: (progress: TransferProgress) => void;
};

type SftpCallback = (error?: Error | null) => void;

const NO_SUCH_FILE = 2;
const PERMISSION_BITS = 0o7777;
const MILLISECONDS_PER_SECOND = 1000;

function typeOf(stats: Stats): RemoteEntryType {
  if (stats.isDirectory()) return 'directory';
  if (stats.isFile()) return 'file';
  return stats.isSymbolicLink() ? 'link' : 'other';
}

/** Names come from the server. One like "../.zshrc" could escape the chosen download folder. */
function hasSafeName({ filename }: FileEntryWithStats): boolean {
  return filename !== '' && filename !== '.' && filename !== '..' && !/[/\\\0]/.test(filename);
}

function toRemoteEntry({ filename, attrs }: FileEntryWithStats): RemoteEntry {
  return {
    name: filename,
    type: typeOf(attrs),
    size: attrs.size,
    modifiedAt: new Date(attrs.mtime * MILLISECONDS_PER_SECOND),
    permissions: attrs.mode & PERMISSION_BITS,
  };
}

function compareEntries(left: RemoteEntry, right: RemoteEntry): number {
  const byType = Number(right.type === 'directory') - Number(left.type === 'directory');
  return byType === 0 ? left.name.localeCompare(right.name) : byType;
}

function isExistingFileError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'EEXIST';
}

export class SftpSession {
  private readonly sftp: SFTPWrapper;

  constructor(sftp: SFTPWrapper) {
    this.sftp = sftp;
  }

  homeDirectory(): Promise<string> {
    return new Promise((resolve, reject) => {
      this.sftp.realpath('.', (error, path) => {
        if (error) reject(this.toError('resolve', '.', error));
        else resolve(path);
      });
    });
  }

  /** Folders first, then by name. */
  list(path: string): Promise<RemoteEntry[]> {
    return new Promise((resolve, reject) => {
      this.sftp.readdir(path, (error, entries) => {
        if (error) reject(this.toError('list', path, error));
        else resolve(entries.filter(hasSafeName).map(toRemoteEntry).sort(compareEntries));
      });
    });
  }

  /**
   * An existing file is rewritten in place, not replaced, so it keeps its owner and permissions.
   * Replacing it as root would, for example, take a site's file away from www-data.
   */
  async upload({ from, to, overwrite = false, onProgress }: TransferOptions): Promise<void> {
    if (!overwrite && (await this.sizeOf(to)) !== null) {
      throw new SshError('ALREADY_EXISTS', `${to} already exists on the server`);
    }
    const { size } = await stat(from);
    const step = this.progressStep(onProgress);
    await this.run('upload', to, (done) => {
      this.sftp.fastPut(from, to, step, done);
    });
    if ((await this.sizeOf(to)) !== size) {
      throw new SshError('TRANSFER_INCOMPLETE', `${to} does not have the expected size after upload`);
    }
  }

  /** Downloads next to the target first, so a dropped connection never leaves half a file. */
  async download({ from, to, overwrite = false, onProgress }: TransferOptions): Promise<void> {
    const partialPath = `${to}.${randomUUID()}.part`;
    const step = this.progressStep(onProgress);
    try {
      await this.run('download', from, (done) => {
        this.sftp.fastGet(from, partialPath, step, done);
      });
      if ((await stat(partialPath)).size !== (await this.sizeOf(from))) {
        throw new SshError('TRANSFER_INCOMPLETE', `${from} changed or was cut off during download`);
      }
      // Unlike rename, link fails when the target exists, so nothing is replaced by accident.
      await (overwrite ? rename(partialPath, to) : link(partialPath, to));
    } catch (error) {
      if (isExistingFileError(error)) throw new SshError('ALREADY_EXISTS', `${to} already exists`, { cause: error });
      throw error;
    } finally {
      await rm(partialPath, { force: true });
    }
  }

  createDirectory(path: string): Promise<void> {
    return this.run('create', path, (done) => {
      this.sftp.mkdir(path, done);
    });
  }

  rename(from: string, to: string): Promise<void> {
    return this.run('rename', from, (done) => {
      this.sftp.rename(from, to, done);
    });
  }

  deleteFile(path: string): Promise<void> {
    return this.run('delete', path, (done) => {
      this.sftp.unlink(path, done);
    });
  }

  /** Fails unless the folder is empty. Recursive deletion is deliberately not offered. */
  deleteEmptyDirectory(path: string): Promise<void> {
    return this.run('delete', path, (done) => {
      this.sftp.rmdir(path, done);
    });
  }

  close(): void {
    this.sftp.end();
  }

  /** Null when there is no such file. */
  private sizeOf(path: string): Promise<number | null> {
    return new Promise((resolve, reject) => {
      this.sftp.stat(path, (error, stats) => {
        if (!error) resolve(stats.size);
        else if ('code' in error && error.code === NO_SUCH_FILE) resolve(null);
        else reject(this.toError('read', path, error));
      });
    });
  }

  private progressStep(onProgress: TransferOptions['onProgress']): {
    step: (transferred: number, chunk: number, total: number) => void;
  } {
    return {
      step: (transferred, _chunk, total) => {
        onProgress?.({ transferred, total });
      },
    };
  }

  private run(action: string, path: string, start: (done: SftpCallback) => void): Promise<void> {
    return new Promise((resolve, reject) => {
      start((error) => {
        if (error) reject(this.toError(action, path, error));
        else resolve();
      });
    });
  }

  private toError(action: string, path: string, cause: Error): SshError {
    return new SshError('SFTP_FAILED', `Could not ${action} ${path}: ${cause.message}`, { cause });
  }
}
