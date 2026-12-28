import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, chown, mkdir, readdir, readFile, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { userInfo } from 'node:os';

import { describe, expect, it, onTestFinished } from 'vitest';

import { readTextFile, saveTextFile } from '@main/remote-files/text-files.js';
import { hasSshd } from '@support/ssh-fixtures.js';
import { openTransfers, type TransferSandbox } from '@support/transfer-sandbox.js';

const REPLACE_ALL = { action: 'replace', isForAll: true } as const;
const LARGE = 60_000_000;
const SERVERS = [
  ['with a shell', []],
  ['with only SFTP', ['ForceCommand internal-sftp']],
] as const;
const isRoot = userInfo().uid === 0;

/** A disk of one megabyte. Only an administrator of a Linux computer can make one. */
function mountSmallDisk(path: string): boolean {
  if (!isRoot || process.platform !== 'linux') return false;
  try {
    execFileSync('mount', ['-t', 'tmpfs', '-o', 'size=1m', 'tmpfs', path], { stdio: 'ignore' });
  } catch {
    return false;
  }
  onTestFinished(() => {
    execFileSync('umount', ['-l', path]);
  });
  return true;
}

function replace({ transfers, sessionId, local, remote }: TransferSandbox, name: string): Promise<unknown> {
  return transfers.upload({ sessionId, directory: remote(''), localPaths: [local(name)] });
}

describe.skipIf(!hasSshd).each(SERVERS)('files on a server %s', (_name, settings) => {
  it('arrive byte for byte, new or in the place of another', async () => {
    const sandbox = await openTransfers(REPLACE_ALL, settings);
    const { transfers, sessionId, local, remote } = sandbox;
    // Random, so parts that arrive in the wrong order would show.
    const first = randomBytes(LARGE);
    const second = randomBytes(LARGE / 2);

    await writeFile(local('data'), first);
    await replace(sandbox, 'data');
    expect(first.equals(await readFile(remote('data')))).toBe(true);
    await chmod(remote('data'), 0o640);
    if (isRoot) await chown(remote('data'), 33, 33);
    const before = await stat(remote('data'));

    await writeFile(local('data'), second);
    await replace(sandbox, 'data');
    expect(second.equals(await readFile(remote('data')))).toBe(true);
    const { ino, uid, gid, mode } = await stat(remote('data'));
    expect({ ino, uid, gid, mode }).toEqual({ ino: before.ino, uid: before.uid, gid: before.gid, mode: before.mode });

    await mkdir(local('back'));
    await transfers.receive({ sessionId, localDirectory: local('back'), remotePaths: [remote('data')] });
    expect(second.equals(await readFile(local('back/data')))).toBe(true);
    expect(await readdir(remote(''))).toEqual(['data']);
  });

  it('keep their content when the disk is full', async (context) => {
    const sandbox = await openTransfers(REPLACE_ALL, settings);
    const { sessions, sessionId, local, remote } = sandbox;
    if (!mountSmallDisk(remote(''))) context.skip();
    await writeFile(remote('app.conf'), 'the old settings');
    const sftp = await sessions.files(sessionId);
    const { version } = await readTextFile(sftp, remote('app.conf'));

    const content = 'x'.repeat(2_000_000);
    const save = saveTextFile(sftp, { path: remote('app.conf'), content, expectedVersion: version });
    await expect(save).rejects.toMatchObject({ code: 'SAVE_UNDONE' });
    expect(await readFile(remote('app.conf'), 'utf8')).toBe('the old settings');

    await writeFile(local('new'), content);
    await expect(replace(sandbox, 'new')).rejects.toMatchObject({ code: 'SFTP_FAILED' });
    expect(await readdir(remote(''))).toEqual(['app.conf']);
  });

  it('can be edited, whatever their names are', async () => {
    const { sessions, sessionId, remote } = await openTransfers(REPLACE_ALL, settings);
    const sftp = await sessions.files(sessionId);
    const names = [
      "it's",
      '$(touch hacked)',
      '`touch hacked`',
      '-rf',
      'a b',
      'a;b',
      'a\\b',
      'wow!',
      'țară',
      'a\nb',
      '"q"',
      '%s',
    ];
    for (const name of names) {
      await writeFile(remote(name), 'old');
      const { version } = await readTextFile(sftp, remote(name));
      await saveTextFile(sftp, { path: remote(name), content: name, expectedVersion: version });
      expect(await readFile(remote(name), 'utf8')).toBe(name);
    }

    expect((await readdir(remote(''))).sort()).toEqual([...names].sort());
  });

  it('are not written over when a colleague saved in the same second', async () => {
    const { sessions, sessionId, remote } = await openTransfers(REPLACE_ALL, settings);
    const sftp = await sessions.files(sessionId);
    await writeFile(remote('a'), 'port=80');
    await utimes(remote('a'), 1000, 1000);
    const { version } = await readTextFile(sftp, remote('a'));
    await writeFile(remote('a'), 'port=81');
    await utimes(remote('a'), 1000, 1000);

    const save = saveTextFile(sftp, { path: remote('a'), content: 'mine', expectedVersion: version });

    await expect(save).rejects.toMatchObject({ code: 'FILE_CHANGED' });
    expect(await readFile(remote('a'), 'utf8')).toBe('port=81');
  });

  it('are changed through a link, which stays a link', async () => {
    const { sessions, sessionId, remote } = await openTransfers(REPLACE_ALL, settings);
    const sftp = await sessions.files(sessionId);
    await writeFile(remote('site.conf'), 'old');
    await symlink(remote('site.conf'), remote('enabled'));
    const { version } = await readTextFile(sftp, remote('enabled'));

    await saveTextFile(sftp, { path: remote('enabled'), content: 'new', expectedVersion: version });

    expect(await readFile(remote('site.conf'), 'utf8')).toBe('new');
    expect((await sftp.list(remote(''))).map(({ name, type }) => [name, type])).toEqual([
      ['enabled', 'link'],
      ['site.conf', 'file'],
    ]);
  });
});

describe.skipIf(!hasSshd)('a file that is being replaced', () => {
  async function startReplacing(): Promise<TransferSandbox & { replacing: Promise<unknown>; next: Buffer }> {
    const sandbox = await openTransfers(REPLACE_ALL);
    const next = randomBytes(LARGE * 4);
    await writeFile(sandbox.local('data'), next);
    await writeFile(sandbox.remote('data'), 'the old content');
    const replacing = replace(sandbox, 'data');
    replacing.catch(() => undefined);
    await expect.poll(() => sandbox.progress.length).toBeGreaterThan(0);
    return { ...sandbox, replacing, next };
  }

  it('stays as it was when the copy is stopped', async () => {
    const { transfers, sessionId, remote, replacing } = await startReplacing();

    transfers.stop(sessionId);

    await expect(replacing).rejects.toMatchObject({ code: 'TRANSFER_STOPPED' });
    expect(await readFile(remote('data'), 'utf8')).toBe('the old content');
    expect(await readdir(remote(''))).toEqual(['data']);
  });

  it('stays as it was when the connection is lost', async () => {
    const { sessions, sessionId, remote, replacing } = await startReplacing();

    sessions.close(sessionId);

    await expect(replacing).rejects.toMatchObject({ code: 'TRANSFER_LEFT_INCOMPLETE' });
    await expect(replacing).rejects.toThrow('was not copied');
    expect(await readFile(remote('data'), 'utf8')).toBe('the old content');
  });

  it('is finished by the server, or left whole next to it, when the connection is lost in the last moment', async () => {
    const { sessions, sessionId, remote, replacing, next } = await startReplacing();

    while ((await stat(remote('data'))).size === 'the old content'.length) await new Promise(setImmediate);
    sessions.close(sessionId);

    await expect(replacing).rejects.toThrow('.part');
    const [part = ''] = (await readdir(remote(''))).filter((name) => name.endsWith('.part'));
    expect(next.equals(await readFile(remote(part)))).toBe(true);
    // Other systems, such as macOS, may end every program of a connection that is gone.
    if (process.platform !== 'linux') return;
    await expect.poll(async () => (await stat(remote('data'))).size, { timeout: 10_000 }).toBe(next.length);
    expect(next.equals(await readFile(remote('data')))).toBe(true);
  });

  it('is not readable for others while it is on its way', async () => {
    const { transfers, sessionId, remote, replacing } = await startReplacing();
    const partial = (await readdir(remote(''))).find((name) => name.endsWith('.part')) ?? '';

    expect((await stat(remote(partial))).mode & 0o777).toBe(0o600);

    transfers.stop(sessionId);
    await replacing.catch(() => undefined);
    expect(existsSync(remote(partial))).toBe(false);
  });

  it('stays as it was when the new one changes on the way', async () => {
    const { local, remote, replacing } = await startReplacing();

    await writeFile(local('data'), 'a build that started again');

    await expect(replacing).rejects.toMatchObject({ code: 'SOURCE_CHANGED' });
    expect(await readFile(remote('data'), 'utf8')).toBe('the old content');
    expect(await readdir(remote(''))).toEqual(['data']);
  });
});
