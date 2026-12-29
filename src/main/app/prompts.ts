import { dialog, type BrowserWindow } from 'electron';

import { formatDate, formatSize } from '@shared/format.js';
import { SAME_TIME_MS } from '../files/same-content.js';

const SHARE_FILTER = { name: 'SSH Manager servers', extensions: ['sshshare'] };
const CONFIRM_BUTTON = 0;
const CANCEL_BUTTON = 1;

type FileFacts = { size: number; modifiedAt: Date };
/** The facts are null when they could not be read. */
export type Conflict = { path: string; place: string; existing: FileFacts | null; incoming: FileFacts | null };
export type ConflictAnswer = { action: 'replace' | 'skip' | 'stop'; isForAll: boolean };

function compareFiles(existing: FileFacts | null, incoming: FileFacts | null): string {
  if (!existing || !incoming) return 'Do you want to replace it?';
  const describe = ({ size, modifiedAt }: FileFacts): string =>
    `${formatSize(size)}, changed ${formatDate(modifiedAt.getTime())}`;
  const isOlder = existing.modifiedAt.getTime() - incoming.modifiedAt.getTime() > SAME_TIME_MS;
  return [
    `There now: ${describe(existing)}`,
    `The new one: ${describe(incoming)}`,
    ...(isOlder ? ['Careful: the one that is there was changed later.'] : []),
    'Do you want to replace it?',
  ].join('\n');
}

/** System dialogs. They belong to the main process, so the page cannot answer them itself. */
export class Prompts {
  private readonly window: BrowserWindow;

  private readonly assertUnlocked: () => void;

  /** The app can lock while a question is open. Then nobody may answer it without the password. */
  constructor(window: BrowserWindow, assertUnlocked: () => void) {
    this.window = window;
    this.assertUnlocked = assertUnlocked;
  }

  async chooseSaveLocation(suggestedName: string): Promise<string | null> {
    const { canceled, filePath } = await this.whileUnlocked(
      dialog.showSaveDialog(this.window, { defaultPath: suggestedName }),
    );
    return canceled ? null : filePath;
  }

  async chooseFiles(): Promise<string[]> {
    const { filePaths } = await this.whileUnlocked(
      dialog.showOpenDialog(this.window, {
        properties: ['openFile', 'openDirectory', 'multiSelections'],
      }),
    );
    return filePaths;
  }

  async chooseShareLocation(): Promise<string | null> {
    const { canceled, filePath } = await this.whileUnlocked(
      dialog.showSaveDialog(this.window, {
        defaultPath: 'servers.sshshare',
        filters: [SHARE_FILTER],
      }),
    );
    return canceled ? null : filePath;
  }

  async chooseShareFile(): Promise<string | null> {
    const { filePaths } = await this.whileUnlocked(
      dialog.showOpenDialog(this.window, {
        properties: ['openFile'],
        filters: [SHARE_FILTER],
      }),
    );
    return filePaths[0] ?? null;
  }

  async chooseExportLocation(name: string, extension: 'csv' | 'jsonl'): Promise<string | null> {
    const { canceled, filePath } = await this.whileUnlocked(
      dialog.showSaveDialog(this.window, {
        defaultPath: `${name.replaceAll(/[/\\:]/g, '-')}.${extension}`,
        filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
      }),
    );
    return canceled ? null : filePath;
  }

  async chooseImportFolder(): Promise<string | null> {
    const { filePaths } = await this.whileUnlocked(
      dialog.showOpenDialog(this.window, {
        message: 'Choose the folder that contains export.json',
        properties: ['openDirectory'],
      }),
    );
    return filePaths[0] ?? null;
  }

  /** One question can answer for every other file of the same copy. */
  async chooseConflict({ path, place, existing, incoming }: Conflict): Promise<ConflictAnswer> {
    const { response, checkboxChecked } = await this.whileUnlocked(
      dialog.showMessageBox(this.window, {
        type: 'warning',
        message: `${path} already exists on ${place}.`,
        detail: compareFiles(existing, incoming),
        buttons: ['Skip', 'Replace', 'Stop copying'],
        defaultId: 0,
        cancelId: 2,
        checkboxLabel: 'Do the same for all other files',
      }),
    );
    const actions = ['skip', 'replace'] as const;
    return { action: actions[response] ?? 'stop', isForAll: checkboxChecked };
  }

  /** Asked by the system when the page still has work in progress. The window waits for the answer. */
  confirmDiscard(): boolean {
    const response = dialog.showMessageBoxSync(this.window, {
      type: 'warning',
      message: 'Quit now?',
      detail: 'There are changes in the editor that are not saved, or files that are still being copied.',
      buttons: ['Quit anyway', 'Cancel'],
      defaultId: CANCEL_BUTTON,
      cancelId: CANCEL_BUTTON,
    });
    return response === CONFIRM_BUTTON;
  }

  confirmDelete(remotePath: string, server: string): Promise<boolean> {
    return this.confirm({
      message: `Delete ${remotePath} on ${server}?`,
      detail: 'It will be permanently removed from the server.',
      action: 'Delete',
    });
  }

  confirmRemoval(label: string): Promise<boolean> {
    return this.confirm({
      message: `Delete “${label}” from the app?`,
      detail: 'The server itself is not affected.',
      action: 'Delete',
    });
  }

  confirmEveryRow(server: string): Promise<boolean> {
    return this.confirm({
      message: `Change every row of the table on ${server}?`,
      detail: 'There is no WHERE that says which rows are meant.',
      action: 'Change every row',
    });
  }

  confirmForget(account: string): Promise<boolean> {
    return this.confirm({
      message: `Forget the login ${account}?`,
      detail: 'Its password is removed from the app. The database itself is not affected.',
      action: 'Forget',
    });
  }

  confirmReveal(label: string): Promise<boolean> {
    return this.confirm({
      message: `Show the password for “${label}”?`,
      detail: 'Make sure nobody else can see your screen.',
      action: 'Show',
    });
  }

  confirmGroupRemoval(label: string): Promise<boolean> {
    return this.confirm({
      message: `Delete the group “${label}”?`,
      detail: 'Its hosts are kept, without a group.',
      action: 'Delete group',
    });
  }

  confirmMerge(label: string, copies: number): Promise<boolean> {
    return this.confirm({
      message: `Keep only the key “${label}”?`,
      detail: `Its hosts will use this key, and ${copies === 1 ? '1 identical copy' : `${copies} identical copies`} will be deleted.`,
      action: 'Keep only this one',
    });
  }

  private async whileUnlocked<Answer>(question: Promise<Answer>): Promise<Answer> {
    const answer = await question;
    this.assertUnlocked();
    return answer;
  }

  private async confirm({
    message,
    detail,
    action,
  }: {
    message: string;
    detail: string;
    action: string;
  }): Promise<boolean> {
    const { response } = await this.whileUnlocked(
      dialog.showMessageBox(this.window, {
        type: 'warning',
        message,
        detail,
        buttons: [action, 'Cancel'],
        defaultId: CANCEL_BUTTON,
        cancelId: CANCEL_BUTTON,
      }),
    );
    return response === CONFIRM_BUTTON;
  }
}
