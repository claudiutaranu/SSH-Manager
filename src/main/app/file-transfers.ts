import { stat } from 'node:fs/promises';
import { basename, posix } from 'node:path';

import type { EventMap } from '../../shared/ipc-contract.js';
import type { SftpSession, TransferOptions, TransferProgress } from '../ssh/sftp-session.js';
import { SshError } from '../ssh/ssh-errors.js';
import { AppError } from './app-error.js';
import type { Prompts } from './prompts.js';
import type { SessionManager } from './session-manager.js';

type Dependencies = {
  sessions: SessionManager;
  prompts: Prompts;
  reportProgress: (progress: EventMap['transfer:progress']) => void;
};

type Upload = { sessionId: string; directory: string; localPaths: readonly string[] };

const PROGRESS_INTERVAL_MS = 100;

export class FileTransfers {
  private readonly dependencies: Dependencies;

  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
  }

  async upload({ sessionId, directory, localPaths }: Upload): Promise<void> {
    const sftp = await this.dependencies.sessions.files(sessionId);
    for (const localPath of localPaths) {
      const name = basename(localPath);
      if (!(await stat(localPath)).isFile()) throw new AppError('NOT_A_FILE', `${name} is not a file`);
      const to = posix.join(directory, name);
      const onProgress = this.progressFor(sessionId, name);
      await this.uploadOne(sftp, { from: localPath, to, onProgress });
    }
  }

  async download(sessionId: string, remotePath: string): Promise<void> {
    const name = posix.basename(remotePath);
    const to = await this.dependencies.prompts.chooseSaveLocation(name);
    if (to === null) return;
    const sftp = await this.dependencies.sessions.files(sessionId);
    // The system save dialog has already asked about replacing an existing file.
    await sftp.download({ from: remotePath, to, overwrite: true, onProgress: this.progressFor(sessionId, name) });
  }

  private async uploadOne(sftp: SftpSession, options: TransferOptions): Promise<void> {
    try {
      await sftp.upload(options);
    } catch (error) {
      if (!(error instanceof SshError) || error.code !== 'ALREADY_EXISTS') throw error;
      if (await this.dependencies.prompts.confirmOverwrite(options.to)) await sftp.upload({ ...options, overwrite: true });
    }
  }

  private progressFor(sessionId: string, name: string): (progress: TransferProgress) => void {
    let lastReport = 0;
    return ({ transferred, total }) => {
      const now = Date.now();
      if (transferred < total && now - lastReport < PROGRESS_INTERVAL_MS) return;
      lastReport = now;
      this.dependencies.reportProgress({ sessionId, name, transferred, total });
    };
  }
}
