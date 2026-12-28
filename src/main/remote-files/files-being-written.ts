import { AppError } from '../app-error.js';

/**
 * Files on servers that this app is writing now. Two writers at once would mix their contents, and
 * a file must not be renamed or deleted halfway.
 */
export class FilesBeingWritten {
  private readonly targets = new Set<string>();

  async write<Value>(hostId: string, path: string, write: () => Promise<Value>): Promise<Value> {
    const target = `${hostId}:${path}`;
    // Also a folder, when a file inside it is being written.
    const isBusy = [...this.targets].some((busy) => busy === target || busy.startsWith(`${target}/`));
    if (isBusy) throw new AppError('FILE_BUSY', `${path} is being written already`);
    this.targets.add(target);
    try {
      return await write();
    } finally {
      this.targets.delete(target);
    }
  }
}
