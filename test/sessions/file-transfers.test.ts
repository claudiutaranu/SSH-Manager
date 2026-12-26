import { existsSync } from 'node:fs';
import { chmod, mkdir, readFile, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import type { ConflictAnswer } from '@main/app/prompts.js';
import { readTextFile, saveTextFile } from '@main/files/text-files.js';
import { FileTransfers } from '@main/sessions/file-transfers.js';
import { SessionManager } from '@main/sessions/session-manager.js';
import type { EventMap } from '@shared/ipc-contract.js';
import { hasSshd, startSshd } from '../support/ssh-fixtures.js';

const BIG_FILE_BYTES = 2 * 1024 ** 3;

type TransferSandbox = {
  sessions: SessionManager;
  sessionId: string;
  transfers: FileTransfers;
  questions: string[];
  progress: EventMap['transfer:progress'][];
  local: (name: string) => string;
  remote: (name: string) => string;
};

async function setUp(answer: ConflictAnswer = { action: 'stop', isForAll: false }): Promise<TransferSandbox> {
  const { host, keys, knownHost, directory } = await startSshd();
  const sessions = new SessionManager({ onData: () => undefined, onClosed: () => undefined });
  const sessionId = await sessions.connect({ host, vault: { keys, knownHosts: [knownHost] } });
  onTestFinished(() => {
    sessions.closeAll();
  });
  const questions: string[] = [];
  const progress: EventMap['transfer:progress'][] = [];
  const transfers = new FileTransfers({
    sessions,
    prompts: {
      chooseConflict: (path) => {
        questions.push(path);
        return Promise.resolve(answer);
      },
      chooseSaveLocation: () => Promise.resolve(null),
    },
    reportProgress: (step) => progress.push(step),
  });
  await mkdir(join(directory, 'local'));
  await mkdir(join(directory, 'remote'));
  return {
    sessions,
    sessionId,
    transfers,
    questions,
    progress,
    local: (name) => join(directory, 'local', name),
    remote: (name) => join(directory, 'remote', name),
  };
}

async function createSite(path: (name: string) => string): Promise<void> {
  await mkdir(path('site/css/empty'), { recursive: true });
  await writeFile(path('site/index.php'), 'index');
  await writeFile(path('site/css/a.css'), 'style');
}

describe.skipIf(!hasSshd)('FileTransfers', () => {
  it('copies a folder with everything in it, there and back', async () => {
    const { transfers, sessionId, progress, local, remote } = await setUp();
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
    const { transfers, sessionId, local, remote } = await setUp();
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
    const { transfers, sessionId, questions, local, remote } = await setUp({ action, isForAll: true });
    await createSite(local);
    await mkdir(remote('site/css'), { recursive: true });
    await writeFile(remote('site/index.php'), 'old');
    await writeFile(remote('site/css/a.css'), 'old');

    await transfers.upload({ sessionId, directory: remote(''), localPaths: [local('site')] });

    expect(questions).toHaveLength(1);
    expect(await readFile(remote('site/index.php'), 'utf8')).toBe(expected);
  });

  it('stops a running copy, removes the half file and keeps the connection', async () => {
    const { transfers, sessions, sessionId, progress, local, remote } = await setUp();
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
    const { transfers, sessions, sessionId, local, remote } = await setUp();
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
    const { transfers, sessions, sessionId, progress, local, remote } = await setUp({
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
    const { transfers, sessions, sessionId, progress, local, remote } = await setUp();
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

  it('says so when stopping leaves a replaced file incomplete', async () => {
    const { transfers, sessionId, progress, local, remote } = await setUp({ action: 'replace', isForAll: false });
    await writeFile(local('big'), '');
    await truncate(local('big'), BIG_FILE_BYTES);
    await writeFile(remote('big'), 'old');

    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('big')] });
    const failure = expect(copy).rejects.toMatchObject({ code: 'TRANSFER_LEFT_INCOMPLETE' });
    await expect.poll(() => progress.length).toBeGreaterThan(0);
    transfers.stop(sessionId);

    await failure;
  });
});

describe.skipIf(!hasSshd)('text files', () => {
  it('saves in place, keeping permissions and every character', async () => {
    const { sessions, sessionId, remote } = await setUp();
    const sftp = await sessions.files(sessionId);
    const original = '\uFEFFlinie\r\nțară';
    await writeFile(remote('app.conf'), original);
    await chmod(remote('app.conf'), 0o640);

    const { content, version } = await readTextFile(sftp, remote('app.conf'));
    await saveTextFile(sftp, { path: remote('app.conf'), content: `${content}!`, expectedVersion: version });

    expect(await readFile(remote('app.conf'), 'utf8')).toBe(`${original}!`);
    expect((await stat(remote('app.conf'))).mode % 0o1000).toBe(0o640);
  });

  it('does not replace what someone else saved meanwhile, unless told to', async () => {
    const { sessions, sessionId, remote } = await setUp();
    const sftp = await sessions.files(sessionId);
    const path = remote('app.conf');
    await writeFile(path, 'one');
    const { version } = await readTextFile(sftp, path);
    await writeFile(path, 'from a colleague');

    const save = saveTextFile(sftp, { path, content: 'mine', expectedVersion: version });

    await expect(save).rejects.toMatchObject({ code: 'FILE_CHANGED' });
    expect(await readFile(path, 'utf8')).toBe('from a colleague');
    await saveTextFile(sftp, { path, content: 'mine', expectedVersion: null });
    expect(await readFile(path, 'utf8')).toBe('mine');
  });

  it('says that the file may be incomplete when saving is cut off', async () => {
    const { sessions, sessionId, remote } = await setUp();
    const sftp = await sessions.openFiles(sessionId);
    await writeFile(remote('app.conf'), 'one');
    const { version } = await readTextFile(sftp, remote('app.conf'));
    vi.spyOn(sftp, 'writeFile').mockRejectedValue(new Error('Not connected'));

    const save = saveTextFile(sftp, { path: remote('app.conf'), content: 'two', expectedVersion: version });

    await expect(save).rejects.toMatchObject({ code: 'SAVE_INTERRUPTED' });
  });

  it('refuses files that are not text or are too large', async () => {
    const { sessions, sessionId, remote } = await setUp();
    const sftp = await sessions.files(sessionId);
    await writeFile(remote('image'), Buffer.from([0xff, 0xd8, 0x00]));
    await writeFile(remote('log'), '');
    await truncate(remote('log'), BIG_FILE_BYTES);

    await expect(readTextFile(sftp, remote('image'))).rejects.toMatchObject({ code: 'NOT_TEXT' });
    await expect(readTextFile(sftp, remote('log'))).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
  });
});
