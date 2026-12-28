import type { DirectoryListing } from '@shared/ipc-contract.js';
import type { RemoteEntry } from '../ssh/remote-entry.js';

export function toDirectoryListing(path: string, entries: readonly RemoteEntry[]): DirectoryListing {
  return { path, entries: entries.map((entry) => ({ ...entry, modifiedAt: entry.modifiedAt.getTime() })) };
}
