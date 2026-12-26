import { mkdir } from 'node:fs/promises';
import { isAbsolute, posix } from 'node:path';

import type { EventMap } from '@shared/ipc-contract.js';
import { AppError } from '../app/app-error.js';
import type { ConflictAnswer, Prompts } from '../app/prompts.js';
import { planDownload, planUpload, type PlannedFile, type TransferPlan } from '../files/transfer-plan.js';
import { isRefusal, type SftpSession, type TransferOptions } from '../ssh/sftp-session.js';
import { SshError } from '../ssh/ssh-errors.js';
import type { SessionManager } from './session-manager.js';

type Dependencies = {
  sessions: Pick<SessionManager, 'files' | 'openFiles'>;
  prompts: Pick<Prompts, 'chooseConflict' | 'chooseSaveLocation'>;
  reportProgress: (progress: EventMap['transfer:progress']) => void;
};

type Upload = { sessionId: string; directory: string; localPaths: readonly string[] };
type Receive = { sessionId: string; localDirectory: string; remotePaths: readonly string[] };
type Place = 'server' | 'computer';
type Copy = {
  sessionId: string;
  place: Place;
  plan: TransferPlan;
  transfer: (options: TransferOptions) => Promise<void>;
};
type RunningCopy = { sftp: SftpSession | null; isStopped: boolean; leftIncomplete: string | null };

const PROGRESS_INTERVAL_MS = 100;

function isReplacingAll(answer: ConflictAnswer | null): boolean {
  return answer?.action === 'replace';
}

/** Copies files and whole folders, one copy at a time for each connection. */
export class FileTransfers {
  private readonly dependencies: Dependencies;
  private readonly running = new Map<string, RunningCopy>();

  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
  }

  upload({ sessionId, directory, localPaths }: Upload): Promise<void> {
    return this.runAlone(sessionId, async (copy, sftp) => {
      const plan = await planUpload(localPaths, directory);
      for (const path of plan.directories) await this.ensureRemoteDirectory(sftp, path);
      const transfer = async (options: TransferOptions): Promise<void> => {
        const writing = { hasStarted: false };
        const onWriteStart = (): void => {
          writing.hasStarted = true;
        };
        try {
          await sftp.upload({ ...options, onWriteStart });
        } catch (error) {
          // Until writing starts, whatever is at the target belongs to someone else.
          if (!writing.hasStarted || isRefusal(error)) throw error;
          // Half of a new file is of no use. One that was being replaced stays, and the user is told.
          if (options.overwrite === true) copy.leftIncomplete = options.to;
          else await this.removePartial(sessionId, options.to);
          throw error;
        }
      };
      await this.copyAll(copy, { sessionId, place: 'server', plan, transfer });
    });
  }

  /** Copies from the server into a folder of this computer. */
  receive({ sessionId, localDirectory, remotePaths }: Receive): Promise<void> {
    if (!isAbsolute(localDirectory)) throw new AppError('LOCAL_FOLDER_UNAVAILABLE', 'Not a full path');
    return this.runAlone(sessionId, async (copy, sftp) => {
      const plan = await planDownload(sftp, remotePaths, localDirectory);
      for (const path of plan.directories) await mkdir(path, { recursive: true });
      await this.copyAll(copy, {
        sessionId,
        place: 'computer',
        plan,
        transfer: (options) => sftp.download(options),
      });
    });
  }

  async download(sessionId: string, from: string): Promise<void> {
    const to = await this.dependencies.prompts.chooseSaveLocation(posix.basename(from));
    if (to === null) return;
    await this.runAlone(sessionId, async (copy, sftp) => {
      const size = (await sftp.describe(from))?.size ?? 0;
      await this.copyAll(copy, {
        sessionId,
        place: 'computer',
        plan: { directories: [], files: [{ from, to, size }] },
        // The system save dialog has already asked about replacing an existing file.
        transfer: (options) => sftp.download({ ...options, overwrite: true }),
      });
    });
  }

  stop(sessionId: string): void {
    const copy = this.running.get(sessionId);
    if (!copy) return;
    copy.isStopped = true;
    // Every operation that is waiting for the server fails at once.
    copy.sftp?.close();
  }

  private async runAlone(
    sessionId: string,
    run: (copy: RunningCopy, sftp: SftpSession) => Promise<void>,
  ): Promise<void> {
    if (this.running.has(sessionId)) throw new AppError('TRANSFER_RUNNING', 'A copy is already running');
    const copy: RunningCopy = { sftp: null, isStopped: false, leftIncomplete: null };
    this.running.set(sessionId, copy);
    try {
      const sftp = await this.dependencies.sessions.openFiles(sessionId);
      copy.sftp = sftp;
      if (copy.isStopped) throw new AppError('TRANSFER_STOPPED', 'Stopped by the user');
      await run(copy, sftp);
    } catch (error) {
      if (copy.leftIncomplete !== null) {
        throw new AppError('TRANSFER_LEFT_INCOMPLETE', `${copy.leftIncomplete} is incomplete`, { cause: error });
      }
      // Whatever broke because of it, the reason is that the user stopped the copy.
      if (copy.isStopped) throw new AppError('TRANSFER_STOPPED', 'Stopped by the user', { cause: error });
      throw error;
    } finally {
      copy.sftp?.close();
      this.running.delete(sessionId);
    }
  }

  private async copyAll(copy: RunningCopy, { sessionId, place, plan, transfer }: Copy): Promise<void> {
    const total = plan.files.reduce((sum, { size }) => sum + size, 0);
    let transferredBefore = 0;
    let answerForAll: ConflictAnswer | null = null;

    for (const [position, file] of plan.files.entries()) {
      if (copy.isStopped) throw new AppError('TRANSFER_STOPPED', 'Stopped by the user');
      const report = this.progressFor({ sessionId, index: position + 1, count: plan.files.length, total }, file);
      const base = transferredBefore;
      const options: TransferOptions = {
        from: file.from,
        to: file.to,
        onProgress: ({ transferred }) => {
          report(base + transferred);
        },
      };
      try {
        await transfer({ ...options, overwrite: isReplacingAll(answerForAll) });
      } catch (error) {
        if (!(error instanceof SshError) || error.code !== 'ALREADY_EXISTS') throw error;
        const answer: ConflictAnswer = answerForAll ?? (await this.dependencies.prompts.chooseConflict(file.to, place));
        const { action } = answer;
        if (answer.isForAll) answerForAll = answer;
        if (action === 'stop') throw new AppError('TRANSFER_STOPPED', 'Stopped by the user', { cause: error });
        if (action === 'replace') await transfer({ ...options, overwrite: true });
      }
      transferredBefore += file.size;
    }
  }

  private async ensureRemoteDirectory(sftp: SftpSession, path: string): Promise<void> {
    const found = await sftp.describe(path);
    if (found === null) await sftp.createDirectory(path);
    else if (found.type !== 'directory') throw new AppError('NOT_A_FILE', `${path} exists and is not a folder`);
  }

  private async removePartial(sessionId: string, path: string): Promise<void> {
    try {
      const sftp = await this.dependencies.sessions.files(sessionId);
      await sftp.deleteFile(path);
    } catch {
      // The connection may be gone too. The message about stopping already warns about leftovers.
    }
  }

  private progressFor(
    copy: Pick<EventMap['transfer:progress'], 'sessionId' | 'index' | 'count' | 'total'>,
    { from }: PlannedFile,
  ): (transferred: number) => void {
    const name = posix.basename(from.replaceAll('\\', '/'));
    let lastReport = 0;
    return (transferred) => {
      const now = Date.now();
      if (transferred < copy.total && now - lastReport < PROGRESS_INTERVAL_MS) return;
      lastReport = now;
      this.dependencies.reportProgress({ ...copy, name, transferred });
    };
  }
}
