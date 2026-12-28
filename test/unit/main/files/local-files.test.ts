import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, onTestFinished } from 'vitest';

import { listLocalDirectory } from '@main/files/local-files.js';

describe('listLocalDirectory', () => {
  it('describes files, folders and links, including broken ones', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'local-'));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    await mkdir(join(directory, 'sites'));
    await writeFile(join(directory, 'notes.txt'), 'hello', { mode: 0o600 });
    await symlink(join(directory, 'sites'), join(directory, 'shortcut'));
    await symlink(join(directory, 'gone'), join(directory, 'broken'));

    const { path, entries } = await listLocalDirectory(directory);

    const byName = Object.fromEntries(entries.map((entry) => [entry.name, entry]));
    expect(path).toBe(directory);
    expect(byName['notes.txt']).toMatchObject({ type: 'file', size: 5, permissions: 0o600 });
    expect(byName.sites).toMatchObject({ type: 'directory' });
    expect(byName.shortcut).toMatchObject({ type: 'link', resolvedType: 'directory' });
    expect(byName.broken).toMatchObject({ type: 'link', resolvedType: 'link' });
  });

  it('starts in the home folder', async () => {
    expect((await listLocalDirectory(null)).path).toBe(homedir());
  });

  it('refuses relative paths and reports folders it cannot open', async () => {
    await expect(listLocalDirectory('../secrets')).rejects.toMatchObject({ code: 'LOCAL_FOLDER_UNAVAILABLE' });
    await expect(listLocalDirectory('/no/such/folder')).rejects.toMatchObject({ code: 'LOCAL_FOLDER_UNAVAILABLE' });
  });
});
