import { randomUUID } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';

const BUFFER_LENGTH = 64 * 1024;
/** The data can be personal, so other users of this computer cannot read the file. */
const OWNER_ONLY = 0o600;

type Write = (text: string) => Promise<void>;

/**
 * Writes next to the target first. When it fails there is neither half a file, which looks
 * like a whole one, nor a hole where an earlier one was.
 */
export async function writeWholeFile(path: string, produce: (write: Write) => Promise<void>): Promise<void> {
  const partialPath = `${path}.${randomUUID()}.part`;
  const file = await open(partialPath, 'wx', OWNER_ONLY);
  let buffer = '';
  const flush = async (): Promise<void> => {
    const text = buffer;
    buffer = '';
    await file.writeFile(text);
  };
  try {
    try {
      await produce(async (text) => {
        buffer += text;
        if (buffer.length > BUFFER_LENGTH) await flush();
      });
      await flush();
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(partialPath, path);
  } finally {
    await rm(partialPath, { force: true });
  }
}
