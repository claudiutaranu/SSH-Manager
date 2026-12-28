import { mkdir, stat } from 'node:fs/promises';
import { isAbsolute, posix } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import type { CopyReport, EventMap } from '@shared/ipc-contract.js';
import { AppError } from '../app-error.js';
import type { Conflict, ConflictAnswer, Prompts } from '../app/prompts.js';
import { planDownload, planUpload, type PlannedFile, type TransferPlan } from './transfer-plan.js';
import type { SftpSession, TransferOptions } from '../ssh/sftp-session.js';
import { isRefusal, SshError } from '../ssh/ssh-errors.js';
import type { FilesBeingWritten } from './files-being-written.js';
import type { SessionManager } from '../sessions/session-manager.js';

type Dependencies = {
  sessions: Pick<SessionManager, 'files' | 'openFiles' | 'hostIdOf' | 'nameOf'>;
  files: FilesBeingWritten;
  prompts: Pick<Prompts, 'chooseConflict' | 'chooseSaveLocation'>;
  reportProgress: (progress: EventMap['transfer:progress']) => void;
};

type Upload = { sessionId: string; directory: string; localPaths: readonly string[] };
type Receive = { sessionId: string; localDirectory: string; remotePaths: readonly string[] };
type Copy = {
  sessionId: string;
  /** Where the files go, in the words of the question about a file that exists already. */
  place: string;
  plan: TransferPlan;
  transfer: (options: TransferOptions) => Promise<void>;
  compare: (file: PlannedFile) => Promise<Pick<Conflict, 'existing' | 'incoming'>>;
};
type RunningCopy = {
  sftp: SftpSession | null;
  isStopped: boolean;
  /** What the user has to know about the file that was being written. */
  problem: string | null;
  whenDone: Promise<unknown>;
};

const PROGRESS_INTERVAL_MS = 100;
/** A silent server must not keep a stopped copy on the screen. */
const CLEANUP_PATIENCE_MS = 5000;
/** Longer than stopping and cleaning up can take together. */
const FINISH_PATIENCE_MS = 9000;

/** Null when it is gone by now. */
async function describeLocal(path: string): Promise<Conflict['existing']> {
  try {
    const { size, mtime } = await stat(path);
    return { size, modifiedAt: mtime };
  } catch {
    return null;
  }
}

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

  upload({ sessionId, directory, localPaths }: Upload): Promise<CopyReport> {
    const { sessions, files } = this.dependencies;
    return this.runAlone(sessionId, async (copy, sftp) => {
      const plan = await planUpload(localPaths, directory);
      for (const path of plan.directories) await this.ensureRemoteDirectory(sftp, path);
      const transfer = async (options: TransferOptions): Promise<void> => {
        const { to } = options;
        await files.write(sessions.hostIdOf(sessionId), to, () => this.send(copy, sftp, { ...options, sessionId }));
      };
      await this.copyAll(copy, {
        sessionId,
        place: sessions.nameOf(sessionId),
        plan,
        transfer,
        compare: async ({ from, to }) => ({ existing: await sftp.describe(to), incoming: await describeLocal(from) }),
      });
      return { leftOut: plan.leftOut };
    });
  }

  /** Copies from the server into a folder of this computer. */
  receive({ sessionId, localDirectory, remotePaths }: Receive): Promise<CopyReport> {
    if (!isAbsolute(localDirectory)) throw new AppError('LOCAL_FOLDER_UNAVAILABLE', 'Not a full path');
    return this.runAlone(sessionId, async (copy, sftp) => {
      const plan = await planDownload(sftp, remotePaths, localDirectory);
      for (const path of plan.directories) await mkdir(path, { recursive: true });
      await this.copyAll(copy, {
        sessionId,
        place: 'this computer',
        plan,
        transfer: (options) => sftp.download(options),
        compare: async ({ from, to }) => ({ existing: await describeLocal(to), incoming: await sftp.describe(from) }),
      });
      return { leftOut: plan.leftOut };
    });
  }

  async download(sessionId: string, from: string): Promise<void> {
    const to = await this.dependencies.prompts.chooseSaveLocation(posix.basename(from));
    if (to === null) return;
    await this.runAlone(sessionId, async (copy, sftp) => {
      const size = (await sftp.describe(from))?.size ?? 0;
      await this.copyAll(copy, {
        sessionId,
        place: 'this computer',
        plan: { directories: [], files: [{ from, to, size }], leftOut: 0 },
        // The system save dialog has already asked about replacing an existing file.
        transfer: (options) => sftp.download({ ...options, overwrite: true }),
        compare: () => Promise.resolve({ existing: null, incoming: null }),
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

  /** Stops the copy and cleans up after it. Needs the connection, so close that afterwards. */
  async finish(sessionId: string): Promise<void> {
    const copy = this.running.get(sessionId);
    if (!copy) return;
    this.stop(sessionId);
    await Promise.race([copy.whenDone, delay(FINISH_PATIENCE_MS, null, { ref: false })]);
  }

  async finishAll(): Promise<void> {
    await Promise.all([...this.running.keys()].map((sessionId) => this.finish(sessionId)));
  }

  private async runAlone<Value>(
    sessionId: string,
    run: (copy: RunningCopy, sftp: SftpSession) => Promise<Value>,
  ): Promise<Value> {
    if (this.running.has(sessionId)) throw new AppError('TRANSFER_RUNNING', 'A copy is already running');
    const done = Promise.withResolvers<null>();
    const copy: RunningCopy = { sftp: null, isStopped: false, problem: null, whenDone: done.promise };
    this.running.set(sessionId, copy);
    try {
      const sftp = await this.dependencies.sessions.openFiles(sessionId);
      copy.sftp = sftp;
      if (copy.isStopped) throw new AppError('TRANSFER_STOPPED', 'Stopped by the user');
      return await run(copy, sftp);
    } catch (error) {
      if (copy.problem !== null) throw new AppError('TRANSFER_LEFT_INCOMPLETE', copy.problem, { cause: error });
      // Whatever broke because of it, the reason is that the user stopped the copy.
      if (copy.isStopped) throw new AppError('TRANSFER_STOPPED', 'Stopped by the user', { cause: error });
      throw error;
    } finally {
      copy.sftp?.close();
      this.running.delete(sessionId);
      done.resolve(null);
    }
  }

  private async copyAll(copy: RunningCopy, { sessionId, place, plan, transfer, compare }: Copy): Promise<void> {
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
        const ask = async (): Promise<ConflictAnswer> =>
          this.dependencies.prompts.chooseConflict({ path: file.to, place, ...(await compare(file)) });
        const answer: ConflictAnswer = answerForAll ?? (await ask());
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

  /** One file to the server. Leaves nothing behind when it fails, or says what is there. */
  private async send(
    copy: RunningCopy,
    sftp: SftpSession,
    { sessionId, ...options }: TransferOptions & { sessionId: string },
  ): Promise<void> {
    const { to } = options;
    const writing: { path: string | null } = { path: null };
    const onWriteStart = (path: string): void => {
      writing.path = path;
    };
    try {
      await sftp.upload({ ...options, onWriteStart });
    } catch (error) {
      if (error instanceof SshError && error.code === 'REPLACE_INCOMPLETE') {
        copy.problem = error.message;
      } else if (writing.path === to) {
        // It was rewritten in place. Unless the server refused, only a part of it is there now.
        if (!isRefusal(error))
          copy.problem = `Copying ended in the middle of ${to}. That file is incomplete on the server: copy it again.`;
      } else if (writing.path !== null && !(await this.removePartial(sessionId, writing.path))) {
        copy.problem = `${to} was not copied. A part of it was left on the server as ${writing.path}, which you can delete.`;
      }
      throw error;
    }
  }

  /** Only for a name made up by this app. False when it may still be there. */
  private async removePartial(sessionId: string, path: string): Promise<boolean> {
    const remove = async (): Promise<boolean> => {
      const sftp = await this.dependencies.sessions.files(sessionId);
      if ((await sftp.describe(path)) !== null) await sftp.deleteFile(path);
      return true;
    };
    try {
      return await Promise.race([remove(), delay(CLEANUP_PATIENCE_MS, false, { ref: false })]);
    } catch {
      return false;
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
