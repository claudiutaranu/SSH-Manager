import { randomUUID } from 'node:crypto';
import { rename, rm, stat } from 'node:fs/promises';
import { dirname, join, posix } from 'node:path';

import type { SFTPWrapper } from 'ssh2';

import { isExistingFileError, nameNewFile } from '../files/name-new-file.js';
import { isSameFile } from '../files/same-content.js';
import {
  compareEntries,
  hasSafeName,
  toRemoteEntry,
  toRemoteStatus,
  type RemoteEntry,
  type RemoteStatus,
} from './remote-entry.js';
import { partialPathFor, replaceFile } from './replace-file.js';
import { ServerShell, type RunCommand } from './server-shell.js';
import { isRefusal, NO_SUCH_FILE, SshError } from './ssh-errors.js';

export type TransferProgress = { transferred: number; total: number };

export type TransferOptions = {
  from: string;
  to: string;
  overwrite?: boolean;
  /** For uploads: tells which file on the server is written from now on. */
  onWriteStart?: (path: string) => void;
  onProgress?: (progress: TransferProgress) => void;
};

type SftpCallback = (error?: Error | null) => void;

const OWNER_ONLY = 0o600;
/** The server takes away from this what its own settings forbid. */
const NEW_FILE = 0o666;
/** A script that could be started here can be started there too. */
const MAY_RUN = 0o111;
/** How long a server may take to confirm that a channel is closed. */
const CLOSE_PATIENCE_MS = 3000;

export class SftpSession {
  private readonly sftp: SFTPWrapper;
  private readonly shell: ServerShell;
  /** Ends every operation that waits. The library forgets some of them when the channel closes. */
  private readonly ended = new AbortController();

  constructor(sftp: SFTPWrapper, runCommand: RunCommand) {
    this.sftp = sftp;
    this.shell = new ServerShell(runCommand);
    // Without a listener a broken reply would close the app. Waiting operations fail on their own.
    sftp.on('error', () => undefined);
    sftp.once('close', () => {
      this.ended.abort();
    });
  }

  onClose(listener: () => void): void {
    this.sftp.once('close', listener);
  }

  homeDirectory(): Promise<string> {
    return this.ask('.', (resolve, reject) => {
      this.sftp.realpath('.', (error, path) => {
        if (error) reject(this.toError('resolve', '.', error));
        else resolve(path);
      });
    });
  }

  /** Folders first, then by name. */
  async list(path: string): Promise<RemoteEntry[]> {
    const entries = await this.ask<RemoteEntry[]>(path, (resolve, reject) => {
      this.sftp.readdir(path, (error, found) => {
        if (error) reject(this.toError('list', path, error));
        else resolve(found.filter(hasSafeName).map(toRemoteEntry));
      });
    });
    const resolved = await Promise.all(entries.map((entry) => this.resolveLink(path, entry)));
    return resolved.sort(compareEntries);
  }

  /**
   * A new file gets its name only when it is whole. Until then it has one that nobody else uses, so
   * cleaning up after a copy that was stopped can never delete anything else.
   *
   * An existing file keeps its owner and permissions: only its content is changed. A new file in its
   * place would, for example, take a site's file away from www-data when root copies it.
   */
  async upload({ from, to, overwrite = false, onWriteStart, onProgress }: TransferOptions): Promise<void> {
    const target = await this.describe(to);
    if (target !== null && !overwrite) throw new SshError('ALREADY_EXISTS', `${to} already exists on the server`);
    if (target !== null) {
      if (target.type !== 'file') throw new SshError('SFTP_FAILED', `${to} is not a file, so it was not replaced`);
      const existing = { ...target, open: () => this.sftp.createReadStream(to) };
      if (await isSameFile(from, existing, this.ended.signal)) return;
      const write = (path: string): Promise<void> => this.send(from, path, onProgress);
      if (await replaceFile({ sftp: this, shell: this.shell, to, write, onWriteStart })) return;
      onWriteStart?.(to);
      await write(to);
      return;
    }
    const partialPath = partialPathFor(to);
    onWriteStart?.(partialPath);
    await this.createFile(partialPath, NEW_FILE | ((await stat(from)).mode & MAY_RUN));
    await this.send(from, partialPath, onProgress);
    // Refused when something has this name by now.
    await this.rename(partialPath, to);
  }

  /** Downloads next to the target first, so a dropped connection never leaves half a file. */
  async download({ from, to, overwrite = false, onProgress }: TransferOptions): Promise<void> {
    const partialPath = join(dirname(to), `.${randomUUID()}.part`);
    const step = (transferred: number, _chunk: number, total: number): void => {
      onProgress?.({ transferred, total });
    };
    try {
      // A log goes on growing meanwhile. What was there at the start has to arrive.
      const expected = (await this.describe(from))?.size ?? 0;
      await this.run('download', from, (done) => {
        this.sftp.fastGet(from, partialPath, { step }, done);
      });
      if ((await stat(partialPath)).size < expected) {
        throw new SshError('TRANSFER_INCOMPLETE', `${from} was cut off during download`);
      }
      await (overwrite ? rename(partialPath, to) : nameNewFile(partialPath, to));
    } catch (error) {
      if (isExistingFileError(error)) throw new SshError('ALREADY_EXISTS', `${to} already exists`, { cause: error });
      throw error;
    } finally {
      await rm(partialPath, { force: true });
    }
  }

  /** Follows links. Null when there is nothing at this path. */
  describe(path: string): Promise<RemoteStatus | null> {
    return this.ask(path, (resolve, reject) => {
      this.sftp.stat(path, (error, stats) => {
        if (!error) {
          resolve(toRemoteStatus(stats));
        } else if ('code' in error && error.code === NO_SUCH_FILE) resolve(null);
        else reject(this.toError('read', path, error));
      });
    });
  }

  readFile(path: string): Promise<Buffer> {
    return this.ask(path, (resolve, reject) => {
      this.sftp.readFile(path, (error, content) => {
        if (error) reject(this.toError('read', path, error));
        else resolve(content);
      });
    });
  }

  /** Safer than `writeFile`. False when this server cannot do it. Then nothing was changed. */
  replaceContent(path: string, content: Buffer): Promise<boolean> {
    const write = (partialPath: string): Promise<void> => this.writeFile(partialPath, content);
    return replaceFile({ sftp: this, shell: this.shell, to: path, write });
  }

  /** Empty, and only for the user of this connection. False when the server does not allow it here. */
  async createPrivateFile(path: string): Promise<boolean> {
    try {
      await this.createFile(path, OWNER_ONLY);
      return true;
    } catch (error) {
      if (isRefusal(error)) return false;
      throw error;
    }
  }

  /** Rewrites the file in place, so it keeps its owner and permissions. */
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
    // A silent server never confirms, and nobody should wait for that.
    setTimeout(() => {
      this.ended.abort();
    }, CLOSE_PATIENCE_MS).unref();
  }

  private createFile(path: string, mode: number): Promise<void> {
    return this.run('create', path, (done) => {
      this.sftp.writeFile(path, '', { mode, flag: 'wx' }, done);
    });
  }

  private async send(from: string, to: string, onProgress: TransferOptions['onProgress']): Promise<void> {
    const before = await stat(from);
    const changed = new SshError(
      'SOURCE_CHANGED',
      `${from} changed while it was being copied, so it was not copied. Try again when nothing writes to it.`,
    );
    await this.run('upload', to, (done) => {
      const step = (transferred: number, chunk: number, total: number): void => {
        onProgress?.({ transferred, total });
        // The end came too early. The library would go on trying to read the rest for ever.
        if (chunk > 0) return;
        done(changed);
        this.close();
      };
      this.sftp.fastPut(from, to, { step }, done);
    });
    // Its start could be from one version and its end from the next, such as when a build is still running.
    const after = await stat(from);
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw changed;
    if ((await this.describe(to))?.size !== before.size) {
      throw new SshError('TRANSFER_INCOMPLETE', `${to} does not have the expected size after upload`);
    }
  }

  /** A broken link, or one we may not follow, stays a plain link. */
  private resolveLink(directory: string, entry: RemoteEntry): Promise<RemoteEntry> {
    if (entry.type !== 'link') return Promise.resolve(entry);
    return this.ask(entry.name, (resolve) => {
      this.sftp.stat(posix.join(directory, entry.name), (error, stats) => {
        resolve(error ? entry : { ...entry, resolvedType: toRemoteStatus(stats).type });
      });
    });
  }

  private ask<Value>(
    path: string,
    start: (resolve: (value: Value) => void, reject: (error: Error) => void) => void,
  ): Promise<Value> {
    const { signal } = this.ended;
    return new Promise<Value>((resolve, reject) => {
      const giveUp = (): void => {
        reject(this.toError('finish with', path, new Error('The connection was closed')));
      };
      if (signal.aborted) {
        giveUp();
        return;
      }
      signal.addEventListener('abort', giveUp, { once: true });
      const stopWaiting = (): void => {
        signal.removeEventListener('abort', giveUp);
      };
      start(
        (value) => {
          stopWaiting();
          resolve(value);
        },
        (error) => {
          stopWaiting();
          reject(error);
        },
      );
    });
  }

  private run(action: string, path: string, start: (done: SftpCallback) => void): Promise<void> {
    return this.ask(path, (resolve, reject) => {
      start((error) => {
        if (error) reject(error instanceof SshError ? error : this.toError(action, path, error));
        else resolve();
      });
    });
  }

  private toError(action: string, path: string, cause: Error): SshError {
    return new SshError('SFTP_FAILED', `Could not ${action} ${path}: ${cause.message}`, { cause });
  }
}
