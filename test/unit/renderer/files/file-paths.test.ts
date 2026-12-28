import { describe, expect, it } from 'vitest';

import { joinPath, parentOf, toBreadcrumbs } from '@renderer/files/file-paths.js';
import { formatSize } from '@shared/format.js';

describe('file paths', () => {
  it('joins a folder and a name with exactly one slash', () => {
    expect(joinPath('/', 'etc')).toBe('/etc');
    expect(joinPath('/srv/www', 'index.php')).toBe('/srv/www/index.php');
  });

  it('splits a path into steps that can be opened, also on Windows', () => {
    expect(toBreadcrumbs('/srv/www')).toEqual([
      { label: '/', path: '/' },
      { label: 'srv', path: '/srv' },
      { label: 'www', path: '/srv/www' },
    ]);
    expect(toBreadcrumbs('C:/Users')).toEqual([
      { label: 'C:/', path: 'C:/' },
      { label: 'Users', path: 'C:/Users' },
    ]);
  });

  it('knows the folder above, and that there is none at the top', () => {
    expect(parentOf('/srv/www')).toBe('/srv');
    expect(parentOf('/srv')).toBe('/');
    expect(parentOf('/')).toBeNull();
    expect(parentOf('C:/')).toBeNull();
  });

  it.each([
    [0, '0 B'],
    [1023, '1,023 B'],
    [1536, '1.5 KB'],
    [5 * 1024 ** 3, '5 GB'],
    [3000 * 1024 ** 4, '3,000 TB'],
  ])('writes %d bytes as %s', (bytes, text) => {
    expect(formatSize(bytes)).toBe(text);
  });
});
