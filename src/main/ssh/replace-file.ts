import { randomUUID } from 'node:crypto';
import { posix } from 'node:path';

import type { ServerShell } from './server-shell.js';
import { SshError } from './ssh-errors.js';

type Replacement = {
  sftp: {
    createPrivateFile: (path: string) => Promise<boolean>;
    deleteFile: (path: string) => Promise<void>;
  };
  shell: ServerShell;
  /** An existing file. */
  to: string;
  /** Writes the whole new content to the given path, and fails when it did not arrive whole. */
  write: (partialPath: string) => Promise<void>;
  onWriteStart?: ((path: string) => void) | undefined;
};

/** A name that nobody else uses, so removing it can never remove anything else. */
export function partialPathFor(to: string): string {
  return posix.join(posix.dirname(to), `.${randomUUID()}.part`);
}

/**
 * Brings the whole new content to the server first, and only then puts it in the place of the old one.
 * Until that moment nothing can harm the old file: no lost connection, no full disk, no Stop button.
 * False when this server cannot do it. Then nothing was changed.
 */
export async function replaceFile({ sftp, shell, to, write, onWriteStart }: Replacement): Promise<boolean> {
  const partialPath = partialPathFor(to);
  onWriteStart?.(partialPath);
  // Not allowed in this folder, although the file itself may well be writable.
  if (!(await sftp.createPrivateFile(partialPath))) return false;
  try {
    if (!(await shell.canCopy(partialPath, to))) {
      await sftp.deleteFile(partialPath);
      return false;
    }
    await write(partialPath);
  } catch (error) {
    // The caller tries again when the connection of this copy is gone.
    await sftp.deleteFile(partialPath).catch(() => undefined);
    throw error;
  }
  if (!(await shell.copy(partialPath, to))) {
    throw new SshError(
      'REPLACE_INCOMPLETE',
      `${to} may be incomplete on the server. The whole new file is next to it, as ${partialPath}.`,
    );
  }
  await sftp.deleteFile(partialPath);
  return true;
}
