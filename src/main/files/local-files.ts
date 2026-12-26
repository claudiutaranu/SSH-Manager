import type { Stats } from 'node:fs';
import { lstat, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';

import type { DirectoryListing, FileEntry } from '@shared/ipc-contract.js';
import { AppError } from '../app/app-error.js';

const PERMISSION_BITS = 0o7777;

function typeOf(stats: Stats): FileEntry['type'] {
  if (stats.isDirectory()) return 'directory';
  if (stats.isFile()) return 'file';
  return stats.isSymbolicLink() ? 'link' : 'other';
}

async function readEntry(directory: string, name: string): Promise<FileEntry | null> {
  const path = join(directory, name);
  try {
    const stats = await lstat(path);
    const target = stats.isSymbolicLink() ? await stat(path).catch(() => stats) : stats;
    return {
      name,
      type: typeOf(stats),
      resolvedType: typeOf(target),
      size: stats.size,
      modifiedAt: stats.mtimeMs,
      permissions: stats.mode & PERMISSION_BITS,
    };
  } catch {
    // Deleted meanwhile, or protected by the system: the rest of the folder is still useful.
    return null;
  }
}

/** Lists a folder of this computer, or the home folder. The page shows "/" on every system. */
export async function listLocalDirectory(path: string | null): Promise<DirectoryListing> {
  if (path !== null && !isAbsolute(path)) throw new AppError('LOCAL_FOLDER_UNAVAILABLE', 'Not a full path');
  const directory = resolve(path ?? homedir());
  try {
    const names = await readdir(directory);
    const entries = await Promise.all(names.map((name) => readEntry(directory, name)));
    return { path: directory.split(sep).join('/'), entries: entries.filter((entry) => entry !== null) };
  } catch (error) {
    throw new AppError('LOCAL_FOLDER_UNAVAILABLE', `Could not open ${directory}`, { cause: error });
  }
}
