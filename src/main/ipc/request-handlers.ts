import type { HandlerDependencies, RequestHandlers } from './handler-types.js';
import { createDatabaseChangeHandlers } from './handlers/database-change-handlers.js';
import { createDatabaseHandlers } from './handlers/database-handlers.js';
import { createFileHandlers } from './handlers/file-handlers.js';
import { createImportHandlers } from './handlers/import-handlers.js';
import { createInventoryHandlers } from './handlers/inventory-handlers.js';
import { createKeyHandlers } from './handlers/key-handlers.js';
import { createSessionHandlers } from './handlers/session-handlers.js';
import { createShareHandlers } from './handlers/share-handlers.js';
import { createVaultHandlers } from './handlers/vault-handlers.js';

export function createRequestHandlers(dependencies: HandlerDependencies): RequestHandlers {
  return {
    ...createVaultHandlers(dependencies),
    ...createInventoryHandlers(dependencies),
    ...createKeyHandlers(dependencies),
    ...createImportHandlers(dependencies),
    ...createShareHandlers(dependencies),
    ...createSessionHandlers(dependencies),
    ...createFileHandlers(dependencies),
    ...createDatabaseHandlers(dependencies),
    ...createDatabaseChangeHandlers(dependencies),
  };
}
