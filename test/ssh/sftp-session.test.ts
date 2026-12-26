import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it, onTestFinished } from 'vitest';

import type { SftpSession, TransferProgress } from '@main/ssh/sftp-session.js';
import { SshConnection } from '@main/ssh/ssh-connection.js';
import { hasSshd, startSshd } from '../support/ssh-fixtures.js';

const LARGE_FILE_BYTES = 5 * 1024 * 1024 + 123;

type SftpSandbox = {
  connection: SshConnection;
  sftp: SftpSession;
  local: (name: string) => string;
  remote: (name: string) => string;
};

async function openSftp(): Promise<SftpSandbox> {
  const { host, keys, knownHost, directory } = await startSshd();
  const connection = await SshConnection.open({ host, vault: { keys, knownHosts: [knownHost] } });
  onTestFinished(() => {
    connection.close();
  });
  await mkdir(join(directory, 'local'));
  await mkdir(join(directory, 'remote'));
  return {
    connection,
    sftp: await connection.openSftp(),
    local: (name) => join(directory, 'local', name),
    remote: (name) => join(directory, 'remote', name),
  };
}

describe.skipIf(!hasSshd)('SftpSession', () => {
  it('uploads and downloads a large file without changing a byte', async () => {
    const { sftp, local, remote } = await openSftp();
    const content = randomBytes(LARGE_FILE_BYTES);
    await writeFile(local('source.bin'), content);
    const progress: TransferProgress[] = [];

    await sftp.upload({
      from: local('source.bin'),
      to: remote('Țară copie.bin'),
      onProgress: (step) => progress.push(step),
    });
    await sftp.download({ from: remote('Țară copie.bin'), to: local('back.bin') });

    expect((await readFile(local('back.bin'))).equals(content)).toBe(true);
    expect(progress.at(-1)).toEqual({ transferred: LARGE_FILE_BYTES, total: LARGE_FILE_BYTES });
  });

  it('transfers empty files', async () => {
    const { sftp, local, remote } = await openSftp();
    await writeFile(local('empty'), '');

    await sftp.upload({ from: local('empty'), to: remote('empty') });
    await sftp.download({ from: remote('empty'), to: local('empty-back') });

    expect((await stat(local('empty-back'))).size).toBe(0);
  });

  it('lists folders first, with size and permissions', async () => {
    const { sftp, remote } = await openSftp();
    await writeFile(remote('a.txt'), 'hello');
    await chmod(remote('a.txt'), 0o640);
    await mkdir(remote('z-folder'));

    const entries = await sftp.list(remote(''));

    expect(entries.map(({ name, type }) => [name, type])).toEqual([
      ['z-folder', 'directory'],
      ['a.txt', 'file'],
    ]);
    expect(entries[1]).toMatchObject({ size: 5, permissions: 0o640 });
  });

  it('follows links to tell folders from files', async () => {
    const { sftp, remote } = await openSftp();
    await mkdir(remote('releases'));
    await writeFile(remote('config'), 'x');
    await symlink('releases', remote('current'));
    await symlink('config', remote('config-link'));
    await symlink('missing', remote('broken'));

    const entries = await sftp.list(remote(''));

    const links = entries.filter(({ type }) => type === 'link').map(({ name, resolvedType }) => [name, resolvedType]);
    expect(links).toEqual([
      ['current', 'directory'],
      ['broken', 'link'],
      ['config-link', 'file'],
    ]);
  });

  it('does not overwrite in either direction unless asked', async () => {
    const { sftp, local, remote } = await openSftp();
    await writeFile(local('file'), 'local');
    await writeFile(remote('file'), 'remote');

    await expect(sftp.upload({ from: local('file'), to: remote('file') })).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
    });
    await expect(sftp.download({ from: remote('file'), to: local('file') })).rejects.toMatchObject({
      code: 'ALREADY_EXISTS',
    });

    expect(await readFile(local('file'), 'utf8')).toBe('local');
    expect(await readFile(remote('file'), 'utf8')).toBe('remote');
    expect(await readdir(local(''))).toEqual(['file']);
  });

  it('overwrites a remote file in place, keeping its identity and permissions', async () => {
    const { sftp, local, remote } = await openSftp();
    await writeFile(local('config'), 'new');
    await writeFile(remote('config'), 'a much longer old value');
    await chmod(remote('config'), 0o640);
    const before = await stat(remote('config'));

    await sftp.upload({ from: local('config'), to: remote('config'), overwrite: true });

    const after = await stat(remote('config'));
    expect(await readFile(remote('config'), 'utf8')).toBe('new');
    expect([after.ino, after.mode]).toEqual([before.ino, before.mode]);
  });

  it('leaves nothing behind when a download fails', async () => {
    const { sftp, local, remote } = await openSftp();

    await expect(sftp.download({ from: remote('missing'), to: local('missing') })).rejects.toMatchObject({
      code: 'SFTP_FAILED',
    });

    expect(await readdir(local(''))).toEqual([]);
  });

  it('fails cleanly when the connection drops during a download', async () => {
    const { connection, sftp, local, remote } = await openSftp();
    await writeFile(remote('big'), randomBytes(LARGE_FILE_BYTES));

    const download = sftp.download({
      from: remote('big'),
      to: local('big'),
      onProgress: () => {
        connection.close();
      },
    });

    await expect(download).rejects.toThrow();
    expect(await readdir(local(''))).toEqual([]);
  });

  it('never replaces a file by renaming another one', async () => {
    const { sftp, remote } = await openSftp();
    await writeFile(remote('a'), 'a');
    await writeFile(remote('b'), 'b');

    await expect(sftp.rename(remote('a'), remote('b'))).rejects.toMatchObject({ code: 'ALREADY_EXISTS' });
    expect(await readFile(remote('b'), 'utf8')).toBe('b');
  });

  it('creates, renames and deletes, but refuses to delete a folder with files', async () => {
    const { sftp, remote } = await openSftp();
    await sftp.createDirectory(remote('old'));
    await sftp.rename(remote('old'), remote('new'));
    await writeFile(remote('new/file'), 'x');

    await expect(sftp.deleteEmptyDirectory(remote('new'))).rejects.toMatchObject({ code: 'SFTP_FAILED' });
    await sftp.deleteFile(remote('new/file'));
    await sftp.deleteEmptyDirectory(remote('new'));

    expect(await sftp.list(remote(''))).toEqual([]);
  });
});
