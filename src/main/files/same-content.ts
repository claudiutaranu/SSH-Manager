import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** Some disks round the time of a file to two seconds. */
export const SAME_TIME_MS = 2000;

type Remote = { size: number; modifiedAt: Date; open: () => Readable };

async function hash(content: Readable, signal: AbortSignal): Promise<string> {
  const sum = createHash('sha256');
  await pipeline(content, sum, { signal });
  return sum.digest('hex');
}

/**
 * A server can be this very computer, or share a disk with it. Rewriting a file with itself would
 * empty it before it is read. When size and time agree, the contents are compared.
 */
export async function isSameFile(localPath: string, remote: Remote, signal: AbortSignal): Promise<boolean> {
  const { size, mtimeMs } = await stat(localPath);
  if (size !== remote.size || Math.abs(mtimeMs - remote.modifiedAt.getTime()) > SAME_TIME_MS) return false;
  const [local, other] = await Promise.all([hash(createReadStream(localPath), signal), hash(remote.open(), signal)]);
  return local === other;
}
