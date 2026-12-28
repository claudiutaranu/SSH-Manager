import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';

import { onTestFinished } from 'vitest';

import type { ConflictAnswer } from '@main/app/prompts.js';
import { FilesBeingWritten } from '@main/remote-files/files-being-written.js';
import { FileTransfers } from '@main/remote-files/file-transfers.js';
import { SessionManager } from '@main/sessions/session-manager.js';
import type { EventMap } from '@shared/ipc-contract.js';
import { startSshd } from './ssh-fixtures.js';

export const BIG_FILE_BYTES = 2 * 1024 ** 3;

export type TransferSandbox = {
  sessions: SessionManager;
  sessionId: string;
  /** The same server in another tab. */
  connectAgain: () => Promise<string>;
  transfers: FileTransfers;
  questions: string[];
  /** Where the user saves a file. Null while the system window is cancelled. */
  saveTo: { path: string | null };
  progress: EventMap['transfer:progress'][];
  local: (name: string) => string;
  remote: (name: string) => string;
};

export async function openTransfers(
  answer: ConflictAnswer = { action: 'stop', isForAll: false },
  serverSettings: readonly string[] = [],
): Promise<TransferSandbox> {
  const { host, keys, knownHost, directory } = await startSshd(serverSettings);
  const sessions = new SessionManager({ onData: () => undefined, onClosed: () => undefined });
  const connectAgain = (): Promise<string> => sessions.connect({ host, vault: { keys, knownHosts: [knownHost] } });
  const sessionId = await connectAgain();
  onTestFinished(() => {
    sessions.closeAll();
  });
  const questions: string[] = [];
  const saveTo: TransferSandbox['saveTo'] = { path: null };
  const progress: EventMap['transfer:progress'][] = [];
  const transfers = new FileTransfers({
    sessions,
    files: new FilesBeingWritten(),
    prompts: {
      chooseConflict: ({ path }) => {
        questions.push(path);
        return Promise.resolve(answer);
      },
      chooseSaveLocation: () => Promise.resolve(saveTo.path),
    },
    reportProgress: (step) => progress.push(step),
  });
  await mkdir(join(directory, 'local'));
  await mkdir(join(directory, 'remote'));
  return {
    sessions,
    sessionId,
    connectAgain,
    transfers,
    questions,
    saveTo,
    progress,
    local: (name) => join(directory, 'local', name),
    remote: (name) => join(directory, 'remote', name),
  };
}
