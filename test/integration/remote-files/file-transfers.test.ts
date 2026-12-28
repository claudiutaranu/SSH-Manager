import { existsSync } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { hasSshd } from '@support/ssh-fixtures.js';
import { BIG_FILE_BYTES, openTransfers } from '@support/transfer-sandbox.js';

async function createSite(path: (name: string) => string): Promise<void> {
  await mkdir(path('site/css/empty'), { recursive: true });
  await writeFile(path('site/index.php'), 'index');
  await writeFile(path('site/css/a.css'), 'style');
}

describe.skipIf(!hasSshd)('FileTransfers', () => {
  it('copies a folder with everything in it, there and back', async () => {
    const { transfers, sessionId, progress, local, remote } = await openTransfers();
    await createSite(local);
    await mkdir(local('back'));

    await transfers.upload({ sessionId, directory: remote(''), localPaths: [local('site')] });
    await transfers.receive({ sessionId, localDirectory: local('back'), remotePaths: [remote('site')] });

    expect(await readFile(remote('site/css/a.css'), 'utf8')).toBe('style');
    expect(await readFile(local('back/site/index.php'), 'utf8')).toBe('index');
    expect(existsSync(local('back/site/css/empty'))).toBe(true);
    expect(progress.at(-1)).toMatchObject({ index: 2, count: 2, transferred: 10, total: 10 });
  });

  it('leaves out links inside a folder, which could lead back to it', async () => {
    const { transfers, sessionId, local, remote } = await openTransfers();
    await createSite(local);
    await symlink('..', local('site/loop'));

    await transfers.upload({ sessionId, directory: remote(''), localPaths: [local('site')] });

    expect(existsSync(remote('site/index.php'))).toBe(true);
    expect(existsSync(remote('site/loop'))).toBe(false);
  });

  it.each([
    { action: 'skip', expected: 'old' },
    { action: 'replace', expected: 'index' },
  ] as const)('asks once and then does the same for all: $action', async ({ action, expected }) => {
    const { transfers, sessionId, questions, local, remote } = await openTransfers({ action, isForAll: true });
    await createSite(local);
    await mkdir(remote('site/css'), { recursive: true });
    await writeFile(remote('site/index.php'), 'old');
    await writeFile(remote('site/css/a.css'), 'old');

    await transfers.upload({ sessionId, directory: remote(''), localPaths: [local('site')] });

    expect(questions).toHaveLength(1);
    expect(await readFile(remote('site/index.php'), 'utf8')).toBe(expected);
  });

  it('stops a running copy, removes the half file and keeps the connection', async () => {
    const { transfers, sessions, sessionId, progress, local, remote } = await openTransfers();
    await writeFile(local('big'), '');
    await truncate(local('big'), BIG_FILE_BYTES);

    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('big')] });
    const failure = expect(copy).rejects.toMatchObject({ code: 'TRANSFER_STOPPED' });
    await expect.poll(() => progress.length).toBeGreaterThan(0);
    const second = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('big')] });
    await expect(second).rejects.toMatchObject({ code: 'TRANSFER_RUNNING' });
    transfers.stop(sessionId);
    await failure;

    expect(existsSync(remote('big'))).toBe(false);
    expect(await (await sessions.files(sessionId)).list(remote(''))).toEqual([]);
  });

  it('never deletes a file that was already there, whenever the copy is stopped', async () => {
    const { transfers, sessions, sessionId, local, remote } = await openTransfers();
    await writeFile(local('config'), 'new');
    await writeFile(remote('config'), 'old');
    const sftp = await sessions.openFiles(sessionId);
    const describeFile = sftp.describe.bind(sftp);
    vi.spyOn(sftp, 'describe').mockImplementation(async (path) => {
      const found = await describeFile(path);
      transfers.stop(sessionId);
      return found;
    });
    vi.spyOn(sessions, 'openFiles').mockResolvedValue(sftp);

    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('config')] });

    await expect(copy).rejects.toMatchObject({ code: 'TRANSFER_STOPPED' });
    expect(await readFile(remote('config'), 'utf8')).toBe('old');
  });

  it('says that a replaced file is incomplete when the connection drops', async () => {
    const { transfers, sessions, sessionId, progress, local, remote } = await openTransfers({
      action: 'replace',
      isForAll: false,
    });
    await writeFile(local('big'), '');
    await truncate(local('big'), BIG_FILE_BYTES);
    await writeFile(remote('big'), 'old');

    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('big')] });
    const failure = expect(copy).rejects.toMatchObject({ code: 'TRANSFER_LEFT_INCOMPLETE' });
    await expect.poll(() => progress.length).toBeGreaterThan(0);
    sessions.close(sessionId);

    await failure;
  });

  it('leaves other file work alone when a copy is stopped', async () => {
    const { transfers, sessions, sessionId, progress, local, remote } = await openTransfers();
    const shared = await sessions.files(sessionId);
    await writeFile(local('big'), '');
    await truncate(local('big'), BIG_FILE_BYTES);

    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('big')] });
    const failure = expect(copy).rejects.toMatchObject({ code: 'TRANSFER_STOPPED' });
    await expect.poll(() => progress.length).toBeGreaterThan(0);
    transfers.stop(sessionId);
    await failure;

    await shared.writeFile(remote('open-in-editor'), Buffer.from('saved'));
    expect(await readFile(remote('open-in-editor'), 'utf8')).toBe('saved');
  });

  it('always ends when it is stopped, whatever it was waiting for', async () => {
    const { transfers, sessionId, local, remote } = await openTransfers();
    await mkdir(remote('many'));
    for (let index = 0; index < 150; index += 1) await writeFile(remote(`many/${index}`), 'x');

    for (let attempt = 0; attempt < 15; attempt += 1) {
      const copy = transfers.receive({
        sessionId,
        localDirectory: local(''),
        remotePaths: [remote('many')],
      });
      const failure = expect(copy).rejects.toMatchObject({ code: 'TRANSFER_STOPPED' });
      await delay(20 + attempt * 4);
      transfers.stop(sessionId);
      await failure;
      await rm(local('many'), { recursive: true, force: true });
    }
  });

  it('says that half of a new file is left when the connection drops', async () => {
    const { transfers, sessions, sessionId, progress, local, remote } = await openTransfers();
    await writeFile(local('big'), '');
    await truncate(local('big'), BIG_FILE_BYTES);

    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('big')] });
    const failure = expect(copy).rejects.toMatchObject({ code: 'TRANSFER_LEFT_INCOMPLETE' });
    await expect.poll(() => progress.length).toBeGreaterThan(0);
    sessions.close(sessionId);

    await failure;
  });

  it('copies a log that goes on growing', async () => {
    const { transfers, sessionId, local, remote } = await openTransfers();
    const size = 20_000_000;
    await writeFile(remote('access.log'), Buffer.alloc(size, 'a'));
    const timer = setInterval(() => void appendFile(remote('access.log'), 'line\n'), 2);
    onTestFinished(() => {
      clearInterval(timer);
    });

    await transfers.receive({ sessionId, localDirectory: local(''), remotePaths: [remote('access.log')] });

    expect((await stat(local('access.log'))).size).toBeGreaterThanOrEqual(size);
  });

  it.skipIf(process.platform === 'win32')('copies files with long and unusual names', async () => {
    const { transfers, sessionId, local, remote } = await openTransfers();
    const names = ['a\\b', 'n'.repeat(240)];
    await mkdir(remote('odd'));
    for (const name of names) await writeFile(remote(`odd/${name}`), 'x');

    await transfers.receive({ sessionId, localDirectory: local(''), remotePaths: [remote('odd')] });

    expect((await readdir(local('odd'))).sort()).toEqual(names);
  });

  it('says so when a server without a shell is left with half of a replaced file', async () => {
    const { transfers, sessionId, progress, local, remote } = await openTransfers(
      { action: 'replace', isForAll: false },
      ['ForceCommand internal-sftp'],
    );
    await writeFile(local('big'), '');
    await truncate(local('big'), BIG_FILE_BYTES);
    await writeFile(remote('big'), 'old');

    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('big')] });
    const failure = expect(copy).rejects.toMatchObject({ code: 'TRANSFER_LEFT_INCOMPLETE' });
    await expect.poll(() => progress.length).toBeGreaterThan(0);
    transfers.stop(sessionId);

    await failure;
  });

  it('saves one file where the user wants it, in the place of the old one, or not at all', async () => {
    const { transfers, sessionId, questions, progress, saveTo, local, remote } = await openTransfers();
    await writeFile(remote('app.log'), 'the new log');
    await writeFile(local('app.log'), 'old');

    await transfers.download(sessionId, remote('app.log'));
    expect(await readFile(local('app.log'), 'utf8')).toBe('old');

    saveTo.path = local('app.log');
    await transfers.download(sessionId, remote('app.log'));
    expect(await readFile(local('app.log'), 'utf8')).toBe('the new log');
    // The system window has asked already.
    expect(questions).toEqual([]);
    expect(progress.at(-1)).toMatchObject({ name: 'app.log', index: 1, count: 1, transferred: 11, total: 11 });
  });

  it('keeps the old file when the one on the server cannot be saved', async () => {
    const { transfers, sessionId, saveTo, local, remote } = await openTransfers();
    await writeFile(local('app.log'), 'old');
    saveTo.path = local('app.log');

    await expect(transfers.download(sessionId, remote('missing'))).rejects.toMatchObject({ code: 'SFTP_FAILED' });

    expect(await readFile(local('app.log'), 'utf8')).toBe('old');
    expect(await readdir(local(''))).toEqual(['app.log']);
  });
});
