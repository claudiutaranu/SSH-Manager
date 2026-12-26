import { dialog, type BrowserWindow } from 'electron';

const CONFIRM_BUTTON = 0;
const CANCEL_BUTTON = 1;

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
    const { filePaths } = await dialog.showOpenDialog(this.window, { properties: ['openFile', 'multiSelections'] });
    return filePaths;
  }

  async chooseImportFolder(): Promise<string | null> {
    const { filePaths } = await dialog.showOpenDialog(this.window, {
      message: 'Alege folderul „clean”, cu hosts.csv',
      properties: ['openDirectory'],
    });
    return filePaths[0] ?? null;
  }

  confirmOverwrite(remotePath: string): Promise<boolean> {
    return this.confirm({ message: `${remotePath} există deja pe server.`, detail: 'Îl înlocuiești?', action: 'Înlocuiește' });
  }

  confirmDelete(remotePath: string): Promise<boolean> {
    return this.confirm({ message: `Ștergi ${remotePath}?`, detail: 'Dispare definitiv de pe server.', action: 'Șterge' });
  }

  confirmRemoval(label: string): Promise<boolean> {
    return this.confirm({ message: `Ștergi „${label}” din aplicație?`, detail: 'Serverul nu e afectat.', action: 'Șterge' });
  }

  private async confirm({ message, detail, action }: { message: string; detail: string; action: string }): Promise<boolean> {
    const { response } = await dialog.showMessageBox(this.window, {
      type: 'warning',
      message,
      detail,
      buttons: [action, 'Renunță'],
      defaultId: CANCEL_BUTTON,
      cancelId: CANCEL_BUTTON,
    });
    return response === CONFIRM_BUTTON;
  }
}
