import { describe, expect, it } from 'vitest';

import { arrangeFiles, formatPermissions, kindOf, type FileFilter } from '@shared/file-list.js';
import type { FileEntry } from '@shared/ipc-contract.js';

function buildEntry(overrides: Partial<FileEntry> = {}): FileEntry {
  const type = overrides.type ?? 'file';
  return { name: 'file.txt', type, resolvedType: type, size: 1, modifiedAt: 1, permissions: 0o644, ...overrides };
}

const DEFAULT_FILTER: FileFilter = { text: '', showsHidden: true, sort: { column: 'name', isDescending: false } };
const ENTRIES = [
  buildEntry({ name: 'file10.log', size: 5 }),
  buildEntry({ name: 'file2.log', size: 9 }),
  buildEntry({ name: 'www', type: 'directory' }),
  buildEntry({ name: '.env', size: 7 }),
];

function namesFor(filter: Partial<FileFilter>): string[] {
  return arrangeFiles(ENTRIES, { ...DEFAULT_FILTER, ...filter }).map(({ name }) => name);
}

describe('file list', () => {
  it('puts folders first and counts numbers as people do', () => {
    expect(namesFor({})).toEqual(['www', '.env', 'file2.log', 'file10.log']);
  });

  it('keeps folders first in every order', () => {
    expect(namesFor({ sort: { column: 'size', isDescending: true } })).toEqual([
      'www',
      'file2.log',
      '.env',
      'file10.log',
    ]);
  });

  it('filters by name and can leave out hidden files', () => {
    expect(namesFor({ text: ' FILE ' })).toEqual(['file2.log', 'file10.log']);
    expect(namesFor({ showsHidden: false })).not.toContain('.env');
  });

  it('writes permissions like ls', () => {
    expect(formatPermissions(buildEntry({ type: 'directory', permissions: 0o755 }))).toBe('drwxr-xr-x');
    expect(formatPermissions(buildEntry({ permissions: 0o640 }))).toBe('-rw-r-----');
  });

  it('names the kind of a file', () => {
    const kinds = ['a.TAR.gz', '.env', 'Makefile', 'end.'].map((name) => kindOf(buildEntry({ name })));
    expect(kinds).toEqual(['gz', 'file', 'file', 'file']);
  });
});
