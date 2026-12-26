import { randomUUID } from 'node:crypto';
import { link, rename, rm, stat } from 'node:fs/promises';
import { posix } from 'node:path';

import type { FileEntryWithStats, SFTPWrapper, Stats } from 'ssh2';

import { SshError } from './ssh-errors.js';

export type RemoteEntryType = 'directory' | 'file' | 'link' | 'other';

export type RemoteEntry = {
  name: string;
  type: RemoteEntryType;
  /** What a link points to. The same as `type` for everything else. */
  resolvedType: RemoteEntryType;
  size: number;
  modifiedAt: Date;
  permissions: number;
};

export type RemoteStatus = Pick<RemoteEntry, 'type' | 'size' | 'modifiedAt'>;

export type TransferProgress = { transferred: number; total: number };

export type TransferOptions = {
  from: string;
  to: string;
  overwrite?: boolean;
  /** Runs once it is certain that this copy, and nobody else, creates or rewrites the target. */
  onWriteStart?: () => void;
  onProgress?: (progress: TransferProgress) => void;
};

type SftpCallback = (error?: Error | null) => void;

const NO_SUCH_FILE = 2;
const PERMISSION_DENIED = 3;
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
    resolvedType: typeOf(attrs),
    size: attrs.size,
    modifiedAt: new Date(attrs.mtime * MILLISECONDS_PER_SECOND),
    permissions: attrs.mode & PERMISSION_BITS,
  };
}

function compareEntries(left: RemoteEntry, right: RemoteEntry): number {
  const byType = Number(right.resolvedType === 'directory') - Number(left.resolvedType === 'directory');
  return byType === 0 ? left.name.localeCompare(right.name) : byType;
}

function isExistingFileError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'EEXIST';
}

/** The server did not even open the file, so nothing in it has changed. */
export function isRefusal(error: unknown): boolean {
  if (!(error instanceof SshError) || !(error.cause instanceof Error) || !('code' in error.cause)) return false;
  return error.cause.code === NO_SUCH_FILE || error.cause.code === PERMISSION_DENIED;
}

export class SftpSession {
  private readonly sftp: SFTPWrapper;

  constructor(sftp: SFTPWrapper) {
    this.sftp = sftp;
    // Without a listener a broken reply would close the app. Waiting operations fail on their own.
    sftp.on('error', () => undefined);
  }

  onClose(listener: () => void): void {
    this.sftp.once('close', listener);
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
  async list(path: string): Promise<RemoteEntry[]> {
    const entries = await new Promise<RemoteEntry[]>((resolve, reject) => {
      this.sftp.readdir(path, (error, found) => {
        if (error) reject(this.toError('list', path, error));
        else resolve(found.filter(hasSafeName).map(toRemoteEntry));
      });
    });
    const resolved = await Promise.all(entries.map((entry) => this.resolveLink(path, entry)));
    return resolved.sort(compareEntries);
  }

  /**
   * An existing file is rewritten in place, not replaced, so it keeps its owner and permissions.
   * Replacing it as root would, for example, take a site's file away from www-data.
   */
  async upload({ from, to, overwrite = false, onWriteStart, onProgress }: TransferOptions): Promise<void> {
    if (!overwrite && (await this.describe(to)) !== null) {
      throw new SshError('ALREADY_EXISTS', `${to} already exists on the server`);
    }
    const { size } = await stat(from);
    const step = this.progressStep(onProgress);
    onWriteStart?.();
    await this.run('upload', to, (done) => {
      this.sftp.fastPut(from, to, step, done);
    });
    if ((await this.describe(to))?.size !== size) {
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
      if ((await stat(partialPath)).size !== (await this.describe(from))?.size) {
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

  /** Follows links. Null when there is nothing at this path. */
  describe(path: string): Promise<RemoteStatus | null> {
    return new Promise((resolve, reject) => {
      this.sftp.stat(path, (error, stats) => {
        if (!error) {
          resolve({
            type: typeOf(stats),
            size: stats.size,
            modifiedAt: new Date(stats.mtime * MILLISECONDS_PER_SECOND),
          });
        } else if ('code' in error && error.code === NO_SUCH_FILE) resolve(null);
        else reject(this.toError('read', path, error));
      });
    });
  }

  readFile(path: string): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      this.sftp.readFile(path, (error, content) => {
        if (error) reject(this.toError('read', path, error));
        else resolve(content);
      });
    });
  }

  /** Rewrites the file in place, for the same reason as `upload`. */
  async writeFile(path: string, content: Buffer): Promise<void> {
    await this.run('save', path, (done) => {
      this.sftp.writeFile(path, content, done);
    });
    if ((await this.describe(path))?.size !== content.length) {
      throw new SshError('TRANSFER_INCOMPLETE', `${path} does not have the expected size after saving`);
    }
  }

  createDirectory(path: string): Promise<void> {
    return this.run('create', path, (done) => {
      this.sftp.mkdir(path, done);
    });
  }

  /** Some servers would replace a file that already has the new name. */
  async rename(from: string, to: string): Promise<void> {
    if ((await this.describe(to)) !== null) throw new SshError('ALREADY_EXISTS', `${to} already exists on the server`);
    await this.run('rename', from, (done) => {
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

  /** A broken link, or one we may not follow, stays a plain link. */
  private resolveLink(directory: string, entry: RemoteEntry): Promise<RemoteEntry> {
    if (entry.type !== 'link') return Promise.resolve(entry);
    return new Promise((resolve) => {
      this.sftp.stat(posix.join(directory, entry.name), (error, stats) => {
        resolve(error ? entry : { ...entry, resolvedType: typeOf(stats) });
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
