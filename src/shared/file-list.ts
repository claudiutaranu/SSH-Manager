import type { FileEntry } from './ipc-contract.js';

export type SortColumn = 'name' | 'modifiedAt' | 'size' | 'kind';
type Sort = { column: SortColumn; isDescending: boolean };
export type FileFilter = { text: string; showsHidden: boolean; sort: Sort };

const PERMISSION_LETTERS = ['r', 'w', 'x'] as const;
const PERMISSION_COUNT = 9;
const TYPE_LETTERS: Record<FileEntry['type'], string> = { directory: 'd', file: '-', link: 'l', other: '?' };

/** "folder", or the extension of a file. ".env" is a hidden name, not an extension. */
export function kindOf({ name, resolvedType }: Pick<FileEntry, 'name' | 'resolvedType'>): string {
  if (resolvedType === 'directory') return 'folder';
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : 'file';
}

/** The form "ls -l" uses, such as "drwxr-xr-x". */
export function formatPermissions({ type, permissions }: Pick<FileEntry, 'type' | 'permissions'>): string {
  const letters = Array.from({ length: PERMISSION_COUNT }, (_unused, index) => {
    const isSet = Math.floor(permissions / 2 ** (PERMISSION_COUNT - 1 - index)) % 2 === 1;
    return isSet ? (PERMISSION_LETTERS[index % PERMISSION_LETTERS.length] ?? '-') : '-';
  });
  return TYPE_LETTERS[type] + letters.join('');
}

/** Much faster than comparing with the language given anew for every pair. */
const NAMES = new Intl.Collator('en', { numeric: true });

function compareBy(column: SortColumn, left: FileEntry, right: FileEntry): number {
  if (column === 'modifiedAt' || column === 'size') return left[column] - right[column];
  if (column === 'kind') return NAMES.compare(kindOf(left), kindOf(right));
  return 0;
}

/** Folders always come first. Entries that are otherwise equal are ordered by name. */
export function arrangeFiles(entries: readonly FileEntry[], { text, showsHidden, sort }: FileFilter): FileEntry[] {
  const search = text.trim().toLowerCase();
  const direction = sort.isDescending ? -1 : 1;
  const isFolder = (entry: FileEntry): number => Number(entry.resolvedType === 'directory');
  return entries
    .filter(({ name }) => (showsHidden || !name.startsWith('.')) && name.toLowerCase().includes(search))
    .sort((left, right) => {
      const byFolder = isFolder(right) - isFolder(left);
      if (byFolder !== 0) return byFolder;
      const byColumn = compareBy(sort.column, left, right);
      const byName = NAMES.compare(left.name, right.name);
      return byColumn === 0 ? byName * (sort.column === 'name' ? direction : 1) : byColumn * direction;
    });
}
