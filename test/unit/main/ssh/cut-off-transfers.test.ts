import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { SFTPWrapper, Stats } from 'ssh2';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';

import type { RunCommand } from '@main/ssh/server-shell.js';
import { SftpSession } from '@main/ssh/sftp-session.js';
import { pretend, standIn } from '@support/stand-in.js';

const EXPECTED_SIZE = 10;
const runNothing: RunCommand = () => Promise.resolve({ code: null, output: '' });
type Done = (error?: Error) => void;

/** A server that says "done" too early. Real ones do this only when something breaks. */
function connectToLiar(): SftpSession {
  const status = standIn<Stats>({ size: EXPECTED_SIZE - 3, mtime: 0, isDirectory: () => false, isFile: () => true });
  const actions = {
    stat: (_path: string, done: (error: undefined, stats: Stats) => void) => {
      done(undefined, { ...status, size: EXPECTED_SIZE });
    },
    fastGet: (...input: unknown[]) => {
      const to = pretend<string>(input[1]);
      const done = pretend<Done>(input[3]);
      void writeFile(to, 'half').then(() => {
        done();
      });
    },
    end: () => undefined,
  };
  return new SftpSession(pretend<SFTPWrapper>(Object.assign(new EventEmitter(), actions)), runNothing);
}

/** Takes whatever it is given, and keeps less of it. */
function connectToForgetful(): SftpSession {
  const status = standIn<Stats>({ size: 3, mtime: 0, isDirectory: () => false, isFile: () => true });
  const accept = (...input: unknown[]): void => {
    pretend<Done>(input.at(-1))();
  };
  const actions = {
    stat: (_path: string, done: (error: undefined, stats: Stats) => void) => {
      done(undefined, status);
    },
    fastPut: accept,
    unlink: accept,
    writeFile: accept,
  };
  return new SftpSession(pretend<SFTPWrapper>(Object.assign(new EventEmitter(), actions)), runNothing);
}

describe('copies that end too early without an error', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'cut-off-'));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
  });

  it('refuses half of a download, and leaves nothing of it', async () => {
    const download = connectToLiar().download({ from: '/srv/a', to: join(directory, 'a') });

    await expect(download).rejects.toMatchObject({ code: 'TRANSFER_INCOMPLETE' });
    expect(await readdir(directory)).toEqual([]);
  });

  it('notices that an upload or a saved text did not arrive whole', async () => {
    const from = join(directory, 'a');
    await writeFile(from, 'x'.repeat(EXPECTED_SIZE));
    const sftp = connectToForgetful();
    const incomplete = { code: 'TRANSFER_INCOMPLETE' };

    await expect(sftp.upload({ from, to: '/srv/a', overwrite: true })).rejects.toMatchObject(incomplete);
    await expect(sftp.writeFile('/srv/a', Buffer.from('0123456789'))).rejects.toMatchObject(incomplete);
  });

  it('gives up at once on a connection that is gone', async () => {
    const wrapper = pretend<SFTPWrapper & EventEmitter>(
      Object.assign(new EventEmitter(), { stat: () => undefined, end: () => undefined }),
    );
    const sftp = new SftpSession(wrapper, runNothing);
    const waiting = expect(sftp.describe('/srv/a')).rejects.toMatchObject({ code: 'SFTP_FAILED' });

    wrapper.emit('close');

    await waiting;
    await expect(sftp.describe('/srv/b')).rejects.toMatchObject({ code: 'SFTP_FAILED' });
  });
});
