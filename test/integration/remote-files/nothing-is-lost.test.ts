import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, stat, symlink, truncate, utimes, writeFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import { hasSshd } from '@support/ssh-fixtures.js';
import { BIG_FILE_BYTES, openTransfers, type TransferSandbox } from '@support/transfer-sandbox.js';

const REPLACE_ALL = { action: 'replace', isForAll: true } as const;

/** Large enough to be still on its way when something else happens. */
async function createBigFile(path: string): Promise<void> {
  await writeFile(path, '');
  await truncate(path, BIG_FILE_BYTES);
}

async function hasStarted({ progress }: TransferSandbox): Promise<void> {
  await expect.poll(() => progress.length).toBeGreaterThan(0);
}

describe.skipIf(!hasSshd)('copying never loses a file', () => {
  it('shows a new file under its name only when it is whole', async () => {
    const sandbox = await openTransfers();
    const { transfers, sessionId, local, remote } = sandbox;
    await createBigFile(local('big'));

    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('big')] });
    const failure = expect(copy).rejects.toMatchObject({ code: 'TRANSFER_STOPPED' });
    await hasStarted(sandbox);
    expect(await readdir(remote(''))).toEqual([expect.stringMatching(/^\.[\w-]{36}\.part$/)]);
    transfers.stop(sessionId);

    await failure;
    expect(await readdir(remote(''))).toEqual([]);
    expect((await stat(local('big'))).size).toBe(BIG_FILE_BYTES);
  });

  it('leaves a file alone that someone else made meanwhile, also when the copy is stopped', async () => {
    const sandbox = await openTransfers();
    const { transfers, sessionId, local, remote } = sandbox;
    await createBigFile(local('big'));
    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('big')] });
    const failure = expect(copy).rejects.toMatchObject({ code: 'TRANSFER_STOPPED' });
    await hasStarted(sandbox);

    await writeFile(remote('big'), 'from a colleague');
    transfers.stop(sessionId);

    await failure;
    expect(await readFile(remote('big'), 'utf8')).toBe('from a colleague');
  });

  it('asks before replacing a file that appeared while it was copying', async () => {
    const sandbox = await openTransfers({ action: 'skip', isForAll: false });
    const { transfers, sessionId, questions, local, remote } = sandbox;
    await writeFile(local('a'), 'x'.repeat(200_000_000));
    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('a')] });
    await hasStarted(sandbox);

    await writeFile(remote('a'), 'from a colleague');
    await copy;

    expect(questions).toEqual([remote('a')]);
    expect(await readFile(remote('a'), 'utf8')).toBe('from a colleague');
    expect(await readdir(remote(''))).toEqual(['a']);
  });

  it('does not empty a file that is copied over itself', async () => {
    const { transfers, sessionId, local } = await openTransfers(REPLACE_ALL);
    await mkdir(local('site'));
    await writeFile(local('site/index.php'), 'the only copy');

    await transfers.upload({ sessionId, directory: local('site'), localPaths: [local('site/index.php')] });
    await transfers.receive({ sessionId, localDirectory: local('site'), remotePaths: [local('site/index.php')] });

    expect(await readFile(local('site/index.php'), 'utf8')).toBe('the only copy');
    expect(await readdir(local('site'))).toEqual(['index.php']);
  });

  it('still replaces another file that happens to have the same size and time', async () => {
    const { transfers, sessionId, local, remote } = await openTransfers(REPLACE_ALL);
    await writeFile(local('a'), 'new');
    await writeFile(remote('a'), 'old');
    await utimes(local('a'), 1000, 1000);
    await utimes(remote('a'), 1000, 1000);

    await transfers.upload({ sessionId, directory: remote(''), localPaths: [local('a')] });

    expect(await readFile(remote('a'), 'utf8')).toBe('new');
  });

  it('lets only one tab at a time replace the same file', async () => {
    const sandbox = await openTransfers(REPLACE_ALL);
    const { transfers, sessions, sessionId, connectAgain, local, remote } = sandbox;
    await createBigFile(local('big'));
    await writeFile(remote('big'), 'old');
    const secondId = await connectAgain();
    const upload = { directory: remote(''), localPaths: [local('big')] };

    const first = expect(transfers.upload({ sessionId, ...upload })).rejects.toMatchObject({
      code: 'TRANSFER_STOPPED',
    });
    await hasStarted(sandbox);
    await expect(transfers.upload({ sessionId: secondId, ...upload })).rejects.toMatchObject({
      code: 'FILE_BUSY',
    });
    transfers.stop(sessionId);
    await first;

    expect(await readFile(remote('big'), 'utf8')).toBe('old');
    sessions.close(secondId);
  });

  it('cleans up before the connection of a tab is closed', async () => {
    const sandbox = await openTransfers();
    const { transfers, sessions, sessionId, local, remote } = sandbox;
    await writeFile(remote('kept'), 'kept');
    await createBigFile(local('big'));
    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('big')] });
    const failure = expect(copy).rejects.toMatchObject({ code: 'TRANSFER_STOPPED' });
    await hasStarted(sandbox);

    await transfers.finishAll();
    sessions.close(sessionId);

    await failure;
    expect(await readdir(remote(''))).toEqual(['kept']);
  });

  it('says what is left when the connection is lost', async () => {
    const sandbox = await openTransfers();
    const { transfers, sessions, sessionId, local, remote } = sandbox;
    await createBigFile(local('big'));
    const copy = transfers.upload({ sessionId, directory: remote(''), localPaths: [local('big')] });
    const failure = expect(copy).rejects.toThrow(/was not copied\. A part of it was left on the server as .*\.part/);
    await hasStarted(sandbox);

    sessions.close(sessionId);

    await failure;
    expect(existsSync(remote('big'))).toBe(false);
  });

  it('replaces neither a folder nor a link that leads nowhere', async () => {
    const { transfers, sessionId, local, remote } = await openTransfers(REPLACE_ALL);
    await writeFile(local('a'), 'new');
    await mkdir(remote('a'));
    await writeFile(remote('a/inside'), 'kept');
    await writeFile(local('link'), 'new');
    await symlink(remote('nowhere'), remote('link'));

    const upload = (name: string): Promise<unknown> =>
      transfers.upload({ sessionId, directory: remote(''), localPaths: [local(name)] });
    await expect(upload('a')).rejects.toMatchObject({ code: 'SFTP_FAILED' });
    await expect(upload('link')).rejects.toMatchObject({ code: 'SFTP_FAILED' });

    expect(await readFile(remote('a/inside'), 'utf8')).toBe('kept');
    expect((await readdir(remote(''))).sort()).toEqual(['a', 'link']);
    expect(existsSync(remote('nowhere'))).toBe(false);
  });

  it('says how many links it left out of a folder, in both directions', async () => {
    const { transfers, sessionId, local, remote } = await openTransfers();
    await mkdir(local('site'));
    await writeFile(local('site/a'), 'a');
    await symlink(local('site/a'), local('site/current'));

    const sent = await transfers.upload({ sessionId, directory: remote(''), localPaths: [local('site')] });
    await symlink(remote('site/a'), remote('site/one'));
    await symlink(remote('nowhere'), remote('site/two'));
    await mkdir(local('back'));
    const received = await transfers.receive({
      sessionId,
      localDirectory: local('back'),
      remotePaths: [remote('site')],
    });

    expect(sent).toEqual({ leftOut: 1 });
    expect(received).toEqual({ leftOut: 2 });
  });

  it('lets a script start on the server too, and gives nobody more than usual', async () => {
    const { transfers, sessionId, local, remote } = await openTransfers();
    await writeFile(local('deploy.sh'), '#!/bin/sh');
    await chmod(local('deploy.sh'), 0o777);
    await writeFile(local('page.html'), 'x');

    await transfers.upload({
      sessionId,
      directory: remote(''),
      localPaths: [local('deploy.sh'), local('page.html')],
    });

    const modeOf = async (name: string): Promise<number> => (await stat(remote(name))).mode & 0o777;
    expect(await modeOf('deploy.sh')).toBe(0o755);
    expect(await modeOf('page.html')).toBe(0o644);
  });
});
