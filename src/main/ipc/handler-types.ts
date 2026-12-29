import type { DatabaseChangeRequests } from '@shared/database-changes.js';
import type { Channel, RequestMap, ResponseMap } from '@shared/ipc-contract.js';

import type { Databases } from '../database/databases.js';
import type { ImportSession } from '../import/import-session.js';
import type { KeyCatalog } from '../inventory/key-catalog.js';
import type { Connector } from '../sessions/connector.js';
import type { FilesBeingWritten } from '../remote-files/files-being-written.js';
import type { FileTransfers } from '../remote-files/file-transfers.js';
import type { SessionManager } from '../sessions/session-manager.js';
import type { ShareFiles } from '../share/share-files.js';
import type { QuickUnlock } from '../vault/quick-unlock.js';
import type { VaultService } from '../vault/vault-service.js';
import type { VaultStore } from '../vault/vault-store.js';
import type { Prompts } from '../app/prompts.js';

type Handler<C extends Channel> = (payload: RequestMap[C]) => Promise<ResponseMap[C]> | ResponseMap[C];
export type RequestHandlers = { [C in Channel]: Handler<C> };

/** The handlers of one area, such as every "files:" channel. */
export type HandlersFor<Prefix extends string> = Pick<RequestHandlers, Extract<Channel, `${Prefix}:${string}`>>;
export type DatabaseChangeChannel = Extract<Channel, keyof DatabaseChangeRequests>;
export type KeyChannel = Extract<Channel, `inventory:${string}-key`>;

export type HandlerDependencies = {
  vault: VaultService;
  store: VaultStore;
  sessions: SessionManager;
  connector: Connector;
  transfers: FileTransfers;
  files: FilesBeingWritten;
  prompts: Prompts;
  catalog: KeyCatalog;
  imports: ImportSession;
  shares: ShareFiles;
  databases: Databases;
  quickUnlock: QuickUnlock;
  lock: () => Promise<void>;
  revealVaultFile: () => void;
  copyText: (text: string) => Promise<void>;
};

/** Every request answers with a value, so "nothing to return" is an explicit null. */
export async function completed(operation: unknown): Promise<null> {
  await operation;
  return null;
}
