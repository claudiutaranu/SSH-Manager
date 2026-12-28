import { createHash } from 'node:crypto';

import type { RemoteTextFile } from '@shared/ipc-contract.js';
import { AppError } from '../app-error.js';
import type { SftpSession } from '../ssh/sftp-session.js';
import { isRefusal, SshError } from '../ssh/ssh-errors.js';

const MAX_EDITABLE_BYTES = 5 * 1024 * 1024;
const NULL_BYTE = 0;

/** Of the content itself. Its size and time stay the same when two people save in the same second. */
function versionOf(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function decode(path: string, bytes: Buffer): string {
  try {
    if (bytes.includes(NULL_BYTE)) throw new TypeError('Contains a null byte');
    // The mark at the start is kept, so saving does not change more than the user did.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (error) {
    throw new AppError('NOT_TEXT', `${path} is not UTF-8 text`, { cause: error });
  }
}

export async function readTextFile(sftp: SftpSession, path: string): Promise<RemoteTextFile> {
  const status = await sftp.describe(path);
  if (status?.type !== 'file') throw new AppError('NOT_A_FILE', `${path} is not a file`);
  if (status.size > MAX_EDITABLE_BYTES) throw new AppError('FILE_TOO_LARGE', `${path} is ${status.size} bytes`);
  const content = await sftp.readFile(path);
  return { content: decode(path, content), version: versionOf(content) };
}

type Save = { path: string; content: string; expectedVersion: string | null };

/** What is on the server now. Null when there is no file, or one too large to have been opened here. */
async function readCurrent(sftp: SftpSession, path: string): Promise<Buffer | null> {
  const status = await sftp.describe(path);
  if (status === null || status.size > MAX_EDITABLE_BYTES) return null;
  if (status.type !== 'file') throw new AppError('NOT_A_FILE', `${path} is not a file`);
  return sftp.readFile(path);
}

/** False when this server cannot do it, and the file has to be rewritten in place. */
async function replaceWhole(sftp: SftpSession, path: string, content: Buffer): Promise<boolean> {
  try {
    return await sftp.replaceContent(path, content);
  } catch (error) {
    if (isRefusal(error)) throw error;
    const isIncomplete = error instanceof SshError && error.code === 'REPLACE_INCOMPLETE';
    throw new AppError(isIncomplete ? 'SAVE_INTERRUPTED' : 'SAVE_UNDONE', `${path} was not saved`, { cause: error });
  }
}

function wasWritten(writing: Promise<void>): Promise<boolean> {
  return writing.then(
    () => true,
    () => false,
  );
}

async function rewrite(
  sftp: SftpSession,
  path: string,
  versions: { next: Buffer; previous: Buffer | null },
): Promise<void> {
  try {
    await sftp.writeFile(path, versions.next);
  } catch (error) {
    if (isRefusal(error)) throw error;
    // The old content had room before, so it fits also when the disk is full.
    const isRestored = versions.previous !== null && (await wasWritten(sftp.writeFile(path, versions.previous)));
    throw new AppError(isRestored ? 'SAVE_UNDONE' : 'SAVE_INTERRUPTED', `${path} was not saved`, { cause: error });
  }
}

/** Refuses to replace changes made by someone else, unless no version is expected. */
export async function saveTextFile(sftp: SftpSession, { path, content, expectedVersion }: Save): Promise<string> {
  const previous = await readCurrent(sftp, path);
  if (expectedVersion !== null && (previous === null || versionOf(previous) !== expectedVersion)) {
    throw new AppError('FILE_CHANGED', `${path} is not the version that was opened`);
  }
  const next = Buffer.from(content, 'utf8');
  const isNew = (await sftp.describe(path)) === null;
  if (isNew || !(await replaceWhole(sftp, path, next))) await rewrite(sftp, path, { next, previous });
  return versionOf(next);
}
