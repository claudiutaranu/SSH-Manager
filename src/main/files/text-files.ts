import type { RemoteTextFile } from '@shared/ipc-contract.js';
import { AppError } from '../app/app-error.js';
import { isRefusal, type RemoteStatus, type SftpSession } from '../ssh/sftp-session.js';

const MAX_EDITABLE_BYTES = 5 * 1024 * 1024;
const NULL_BYTE = 0;

/** Changes whenever the file does, as far as the server can tell. */
function versionOf({ size, modifiedAt }: RemoteStatus): string {
  return `${size}-${modifiedAt.getTime()}`;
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
  return { content: decode(path, await sftp.readFile(path)), version: versionOf(status) };
}

type Save = { path: string; content: string; expectedVersion: string | null };

/** Refuses to replace changes made by someone else, unless no version is expected. */
export async function saveTextFile(sftp: SftpSession, { path, content, expectedVersion }: Save): Promise<string> {
  const current = await sftp.describe(path);
  if (expectedVersion !== null && (!current || versionOf(current) !== expectedVersion)) {
    throw new AppError('FILE_CHANGED', `${path} is not the version that was opened`);
  }
  try {
    await sftp.writeFile(path, Buffer.from(content, 'utf8'));
  } catch (error) {
    if (isRefusal(error)) throw error;
    throw new AppError('SAVE_INTERRUPTED', `${path} may be incomplete`, { cause: error });
  }
  const saved = await sftp.describe(path);
  if (!saved) throw new AppError('FILE_CHANGED', `${path} disappeared while saving`);
  return versionOf(saved);
}
