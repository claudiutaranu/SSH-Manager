import type { Stats } from 'node:fs';
import { lstat, readdir, stat } from 'node:fs/promises';
import { basename, join, posix } from 'node:path';

import { AppError } from '../app-error.js';
import type { SftpSession } from '../ssh/sftp-session.js';

export type PlannedFile = { from: string; to: string; size: number };
/** Folders are listed before anything inside them. */
export type TransferPlan = {
  directories: string[];
  files: PlannedFile[];
  /** How many links and other special files inside the folders are not copied. */
  leftOut: number;
};

const MAX_FILES = 100_000;
/** Such a name would leave the chosen folder. */
const UNSAFE_NAME = /^\.{0,2}$|[/\\\0]/;

function assertNotTooMany({ files }: TransferPlan): void {
  if (files.length > MAX_FILES) throw new AppError('TOO_MANY_FILES', `More than ${MAX_FILES} files`);
}

async function addLocal(plan: TransferPlan, from: string, target: { to: string; stats: Stats }): Promise<void> {
  const { to, stats } = target;
  if (stats.isFile()) {
    plan.files.push({ from, to, size: stats.size });
    assertNotTooMany(plan);
    return;
  }
  if (!stats.isDirectory()) {
    plan.leftOut += 1;
    return;
  }
  plan.directories.push(to);
  for (const name of (await readdir(from)).sort()) {
    const path = join(from, name);
    // Links inside a folder are left out: one that points to a parent folder would never end.
    await addLocal(plan, path, { to: posix.join(to, name), stats: await lstat(path) });
  }
}

/** Finds every file to send. Links are followed only when the user chose them directly. */
export async function planUpload(localPaths: readonly string[], directory: string): Promise<TransferPlan> {
  const plan: TransferPlan = { directories: [], files: [], leftOut: 0 };
  for (const path of localPaths) {
    await addLocal(plan, path, { to: posix.join(directory, basename(path)), stats: await stat(path) });
  }
  return plan;
}

async function addRemoteFolder(plan: TransferPlan, sftp: SftpSession, folder: PlannedFile): Promise<void> {
  plan.directories.push(folder.to);
  for (const { name, type, size } of await sftp.list(folder.from)) {
    const child = { from: posix.join(folder.from, name), to: join(folder.to, name), size };
    if (type === 'directory') await addRemoteFolder(plan, sftp, child);
    else if (type === 'file') plan.files.push(child);
    else plan.leftOut += 1;
    assertNotTooMany(plan);
  }
}

/** Finds every file to fetch, with the same rule for links. */
export async function planDownload(
  sftp: SftpSession,
  remotePaths: readonly string[],
  localDirectory: string,
): Promise<TransferPlan> {
  const plan: TransferPlan = { directories: [], files: [], leftOut: 0 };
  for (const from of remotePaths) {
    const name = posix.basename(from);
    if (UNSAFE_NAME.test(name)) throw new AppError('NOT_A_FILE', `${from} has no usable name`);
    const found = await sftp.describe(from);
    const item = { from, to: join(localDirectory, name), size: found?.size ?? 0 };
    if (found?.type === 'directory') await addRemoteFolder(plan, sftp, item);
    else plan.files.push(item);
  }
  return plan;
}
