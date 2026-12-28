import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';

import type { ImportPreview, ShareSelection } from '@shared/ipc-contract.js';
import { AppError } from '../app-error.js';
import type { Prompts } from '../app/prompts.js';
import { writeWholeFile } from '../files/write-whole-file.js';
import type { ImportSession } from '../import/import-session.js';
import type { VaultCrypto } from '../vault/vault-crypto.js';
import type { VaultService } from '../vault/vault-service.js';
import { createShareFile, openShareFile } from './share-file.js';

type Dependencies = {
  vault: Pick<VaultService, 'read'>;
  crypto: VaultCrypto;
  prompts: Pick<Prompts, 'chooseShareLocation' | 'chooseShareFile'>;
  imports: Pick<ImportSession, 'open'>;
};

const MAX_FILE_BYTES = 50 * 1024 * 1024;

/** Saves chosen hosts for a colleague, and opens what a colleague has sent. */
export class ShareFiles {
  private readonly dependencies: Dependencies;
  private chosenPath: string | null = null;

  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
  }

  /** False when the user closed the system window without choosing a place. */
  async save(selection: ShareSelection): Promise<boolean> {
    const { vault, crypto, prompts } = this.dependencies;
    const path = await prompts.chooseShareLocation();
    if (path === null) return false;
    const content = createShareFile(crypto, vault.read(), selection);
    await writeWholeFile(path, (write) => write(content));
    return true;
  }

  /** Remembers the file here, so the page cannot ask for any other. */
  async choose(): Promise<string | null> {
    this.chosenPath = await this.dependencies.prompts.chooseShareFile();
    return this.chosenPath === null ? null : basename(this.chosenPath);
  }

  async open(password: string): Promise<ImportPreview> {
    const { crypto, imports } = this.dependencies;
    if (this.chosenPath === null) throw new AppError('SHARE_NOT_CHOSEN', 'No file was chosen');
    if ((await stat(this.chosenPath)).size > MAX_FILE_BYTES) throw new AppError('SHARE_INVALID', 'Too large');
    return imports.open(openShareFile(crypto, await readFile(this.chosenPath, 'utf8'), password));
  }
}
