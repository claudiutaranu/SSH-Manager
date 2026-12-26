import { dialog, type BrowserWindow } from 'electron';

const SHARE_FILTER = { name: 'SSH Manager servers', extensions: ['sshshare'] };
const CONFIRM_BUTTON = 0;
const CANCEL_BUTTON = 1;

export type ConflictAnswer = { action: 'replace' | 'skip' | 'stop'; isForAll: boolean };

/** System dialogs. They belong to the main process, so the page cannot answer them itself. */
export class Prompts {
  private readonly window: BrowserWindow;

  constructor(window: BrowserWindow) {
    this.window = window;
  }

  async chooseSaveLocation(suggestedName: string): Promise<string | null> {
    const { canceled, filePath } = await dialog.showSaveDialog(this.window, { defaultPath: suggestedName });
    return canceled ? null : filePath;
  }

  async chooseFiles(): Promise<string[]> {
    const { filePaths } = await dialog.showOpenDialog(this.window, {
      properties: ['openFile', 'openDirectory', 'multiSelections'],
    });
    return filePaths;
  }

  async chooseShareLocation(): Promise<string | null> {
    const { canceled, filePath } = await dialog.showSaveDialog(this.window, {
      defaultPath: 'servers.sshshare',
      filters: [SHARE_FILTER],
    });
    return canceled ? null : filePath;
  }

  async chooseShareFile(): Promise<string | null> {
    const { filePaths } = await dialog.showOpenDialog(this.window, {
      properties: ['openFile'],
      filters: [SHARE_FILTER],
    });
    return filePaths[0] ?? null;
  }

  async chooseImportFolder(): Promise<string | null> {
    const { filePaths } = await dialog.showOpenDialog(this.window, {
      message: 'Choose the folder that contains export.json',
      properties: ['openDirectory'],
    });
    return filePaths[0] ?? null;
  }

  /** One question can answer for every other file of the same copy. */
  async chooseConflict(path: string, place: 'server' | 'computer'): Promise<ConflictAnswer> {
    const { response, checkboxChecked } = await dialog.showMessageBox(this.window, {
      type: 'warning',
      message: `${path} already exists on ${place === 'server' ? 'the server' : 'this computer'}.`,
      detail: 'Do you want to replace it?',
      buttons: ['Skip', 'Replace', 'Stop copying'],
      defaultId: 0,
      cancelId: 2,
      checkboxLabel: 'Do the same for all other files',
    });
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

  confirmDelete(remotePath: string): Promise<boolean> {
    return this.confirm({
      message: `Delete ${remotePath}?`,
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

  private async confirm({
    message,
    detail,
    action,
  }: {
    message: string;
    detail: string;
    action: string;
  }): Promise<boolean> {
    const { response } = await dialog.showMessageBox(this.window, {
      type: 'warning',
      message,
      detail,
      buttons: [action, 'Cancel'],
      defaultId: CANCEL_BUTTON,
      cancelId: CANCEL_BUTTON,
    });
    return response === CONFIRM_BUTTON;
  }
}
