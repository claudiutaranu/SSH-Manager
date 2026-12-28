import type { FileEntryWithStats, Stats } from 'ssh2';

type RemoteEntryType = 'directory' | 'file' | 'link' | 'other';

export type RemoteEntry = {
  name: string;
  type: RemoteEntryType;
  /** What a link points to. The same as `type` for everything else. */
  resolvedType: RemoteEntryType;
  size: number;
  modifiedAt: Date;
  permissions: number;
};

export type RemoteStatus = Pick<RemoteEntry, 'type' | 'size' | 'modifiedAt'>;

const PERMISSION_BITS = 0o7777;
const MILLISECONDS_PER_SECOND = 1000;
/** A Unix file may have a "\\" in its name. On Windows it would lead into another folder. */
const UNSAFE_CHARACTERS = process.platform === 'win32' ? /[/\\\0]/ : /[/\0]/;

function typeOf(stats: Stats): RemoteEntryType {
  if (stats.isDirectory()) return 'directory';
  if (stats.isFile()) return 'file';
  return stats.isSymbolicLink() ? 'link' : 'other';
}

/** Names come from the server. One like "../.zshrc" could escape the chosen download folder. */
export function hasSafeName({ filename }: FileEntryWithStats): boolean {
  return filename !== '' && filename !== '.' && filename !== '..' && !UNSAFE_CHARACTERS.test(filename);
}

export function toRemoteEntry({ filename, attrs }: FileEntryWithStats): RemoteEntry {
  return {
    name: filename,
    type: typeOf(attrs),
    resolvedType: typeOf(attrs),
    size: attrs.size,
    modifiedAt: new Date(attrs.mtime * MILLISECONDS_PER_SECOND),
    permissions: attrs.mode & PERMISSION_BITS,
  };
}

export function compareEntries(left: RemoteEntry, right: RemoteEntry): number {
  const byType = Number(right.resolvedType === 'directory') - Number(left.resolvedType === 'directory');
  return byType === 0 ? left.name.localeCompare(right.name) : byType;
}

export function toRemoteStatus(stats: Stats): RemoteStatus {
  return {
    type: typeOf(stats),
    size: stats.size,
    modifiedAt: new Date(stats.mtime * MILLISECONDS_PER_SECOND),
  };
}
