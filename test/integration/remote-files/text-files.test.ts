import { chmod, readFile, stat, truncate, writeFile } from 'node:fs/promises';

import { describe, expect, it, vi } from 'vitest';

import { readTextFile, saveTextFile } from '@main/remote-files/text-files.js';
import { hasSshd } from '@support/ssh-fixtures.js';
import { BIG_FILE_BYTES, openTransfers } from '@support/transfer-sandbox.js';

describe.skipIf(!hasSshd)('text files', () => {
  it('saves in place, keeping permissions and every character', async () => {
    const { sessions, sessionId, remote } = await openTransfers();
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
    const { sessions, sessionId, remote } = await openTransfers();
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
    const { sessions, sessionId, remote } = await openTransfers();
    const sftp = await sessions.openFiles(sessionId);
    await writeFile(remote('app.conf'), 'one');
    const { version } = await readTextFile(sftp, remote('app.conf'));
    // A server without a shell, so the file is rewritten in place, and the old text cannot go back either.
    vi.spyOn(sftp, 'replaceContent').mockResolvedValue(false);
    vi.spyOn(sftp, 'writeFile').mockRejectedValue(new Error('Not connected'));

    const save = saveTextFile(sftp, { path: remote('app.conf'), content: 'two', expectedVersion: version });

    await expect(save).rejects.toMatchObject({ code: 'SAVE_INTERRUPTED' });
  });

  it('refuses files that are not text or are too large', async () => {
    const { sessions, sessionId, remote } = await openTransfers();
    const sftp = await sessions.files(sessionId);
    await writeFile(remote('image'), Buffer.from([0xff, 0xd8, 0x00]));
    await writeFile(remote('log'), '');
    await truncate(remote('log'), BIG_FILE_BYTES);

    await expect(readTextFile(sftp, remote('image'))).rejects.toMatchObject({ code: 'NOT_TEXT' });
    await expect(readTextFile(sftp, remote('log'))).rejects.toMatchObject({ code: 'FILE_TOO_LARGE' });
  });
});
