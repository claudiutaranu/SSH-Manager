import { constants } from 'node:fs';
import { copyFile, link } from 'node:fs/promises';

/** USB sticks and some network drives cannot give one file two names. */
const NO_LINKS_CODES = new Set(['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'ENOSYS']);

export function isExistingFileError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'EEXIST';
}

/** Gives the finished file its name. Unlike rename, this fails when something has that name already. */
export async function nameNewFile(partialPath: string, to: string): Promise<void> {
  try {
    await link(partialPath, to);
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : null;
    if (typeof code !== 'string' || !NO_LINKS_CODES.has(code)) throw error;
    await copyFile(partialPath, to, constants.COPYFILE_EXCL);
  }
}
