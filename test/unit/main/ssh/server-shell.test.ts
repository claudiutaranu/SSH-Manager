import { execFileSync, spawn } from 'node:child_process';
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { replaceFile } from '@main/ssh/replace-file.js';
import { ServerShell, type CommandResult, type RunCommand } from '@main/ssh/server-shell.js';

const YES: CommandResult = { code: 0, output: 'Welcome!\nsize=0;' };

function shellThatAnswers(...answers: CommandResult[]): ServerShell {
  return new ServerShell(() => Promise.resolve(answers.shift() ?? { code: null, output: '' }));
}

describe('ServerShell', () => {
  it('trusts only a shell that proves it sees the same file', async () => {
    expect(await shellThatAnswers(YES).canCopy('/a', '/b')).toBe(true);
    // For example a server that answers every command with a greeting, or shows other folders.
    for (const answer of [
      { code: 0, output: 'Hello' },
      { code: 0, output: '' },
      { code: 1, output: '' },
      { code: null, output: 'size=0;' },
    ])
      expect(await shellThatAnswers(answer).canCopy('/a', '/b'), JSON.stringify(answer)).toBe(false);
  });

  it('never runs anything for a name that shells read in different ways', async () => {
    const run = vi.fn(() => Promise.resolve(YES));

    for (const name of ['/a\\b', '/a\nb', '/a!b']) expect(await new ServerShell(run).canCopy('/x', name)).toBe(false);

    expect(run).not.toHaveBeenCalled();
  });

  it('gives up on a shell that hangs', async () => {
    const shell = new ServerShell(() => Promise.withResolvers<CommandResult>().promise);

    expect(await shell.canCopy('/a', '/b')).toBe(false);
  });
});

describe.skipIf(process.platform === 'win32')('the copy on the server', () => {
  it.each(['SIGHUP', 'SIGTERM', 'SIGPIPE'] as const)('goes on when the server sends it %s', async (signal) => {
    const directory = await mkdtemp(join(tmpdir(), 'copy-'));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const [from, to] = [join(directory, 'from'), join(directory, 'to')];
    execFileSync('mkfifo', [from]);
    await writeFile(to, 'old');
    // A group of its own, as a server makes for every connection.
    const run: RunCommand = (command) =>
      new Promise((resolve) => {
        const child = spawn('sh', ['-c', command], { detached: true, stdio: 'ignore' });
        child.on('exit', (code) => {
          resolve({ code, output: '' });
        });
        void sendInTwoParts(child.pid ?? 0);
      });
    const sendInTwoParts = async (group: number): Promise<void> => {
      const pipe = await open(from, 'w');
      await pipe.write('first ');
      await expect.poll(() => readFile(to, 'utf8')).toBe('first ');
      process.kill(-group, signal);
      await pipe.write('second');
      await pipe.close();
    };

    // The shell around it may end, and then nobody hears how the copy went.
    await new ServerShell(run).copy(from, to);

    await expect.poll(() => readFile(to, 'utf8')).toBe('first second');
  });
});

describe('replaceFile', () => {
  const sftp = {
    createPrivateFile: vi.fn(() => Promise.resolve(true)),
    deleteFile: vi.fn(() => Promise.resolve()),
  };

  it('writes nothing when the folder does not allow a second file', async () => {
    const write = vi.fn(() => Promise.resolve());
    sftp.createPrivateFile.mockResolvedValueOnce(false);

    expect(await replaceFile({ sftp, shell: shellThatAnswers(YES), to: '/etc/a', write })).toBe(false);

    expect(write).not.toHaveBeenCalled();
    expect(sftp.deleteFile).not.toHaveBeenCalled();
  });

  it('keeps the whole new file when the server breaks off in the last step', async () => {
    const write = vi.fn(() => Promise.resolve());

    const replacing = replaceFile({ sftp, shell: shellThatAnswers(YES), to: '/etc/a', write });

    await expect(replacing).rejects.toMatchObject({ code: 'REPLACE_INCOMPLETE' });
    await expect(replacing).rejects.toThrow(/\/etc\/\.[\w-]{36}\.part/);
    expect(sftp.deleteFile).not.toHaveBeenCalled();
  });
});
