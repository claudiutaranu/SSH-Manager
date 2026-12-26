import type { ImportPreview, ImportReport, ImportSelection } from '@shared/ipc-contract.js';

import { AppError } from '../app/app-error.js';
import type { KeyCatalog } from '../inventory/key-catalog.js';
import type { VaultService } from '../vault/vault-service.js';
import { applyImport } from './apply-import.js';
import { previewImport } from './preview-import.js';
import type { ImportSource } from './import-source.js';

type Dependencies = { vault: VaultService; catalog: KeyCatalog };

/** Holds an opened export while the user chooses. It contains passwords, so it is dropped as soon as possible. */
export class ImportSession {
  private readonly dependencies: Dependencies;
  private source: ImportSource | null = null;

  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
  }

  open(source: ImportSource): ImportPreview {
    this.clear();
    const { vault, catalog } = this.dependencies;
    const preview = previewImport(source, vault.read(), catalog);
    this.source = source;
    return preview;
  }

  async apply(selection: ImportSelection): Promise<ImportReport> {
    if (!this.source) throw new AppError('IMPORT_EXPIRED', 'No export is open');
    const { vault, catalog } = this.dependencies;
    const run = applyImport(this.source, selection, catalog);
    let report: ImportReport = { hosts: 0, keys: 0, groups: 0 };
    await vault.update((original) => {
      const result = run(original);
      report = result.report;
      return result.data;
    });
    this.clear();
    return report;
  }

  clear(): void {
    this.source = null;
  }
}
