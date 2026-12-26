import type { Channel, RequestMap, ResponseMap } from '../../shared/ipc-contract.js';
import { importSources, readTermiusFolder } from '../import/import-termius.js';
import type { VaultStore } from '../vault/vault-store.js';
import type { VaultService } from '../vault/vault-service.js';
import type { Connector } from './connector.js';
import type { FileTransfers } from './file-transfers.js';
import { deleteHost, deleteKey, saveHost, saveKey, toInventory } from './inventory.js';
import type { Prompts } from './prompts.js';
import type { SessionManager } from './session-manager.js';

type Handler<C extends Channel> = (payload: RequestMap[C]) => Promise<ResponseMap[C]> | ResponseMap[C];
export type RequestHandlers = { [C in Channel]: Handler<C> };

export type HandlerDependencies = {
  vault: VaultService;
  store: VaultStore;
  sessions: SessionManager;
  connector: Connector;
  transfers: FileTransfers;
  prompts: Prompts;
  lock: () => Promise<void>;
  revealVaultFile: () => void;
};

type HandlersFor<Prefix extends string> = Pick<RequestHandlers, Extract<Channel, `${Prefix}:${string}`>>;

async function completed(operation: unknown): Promise<null> {
  await operation;
  return null;
}

function createVaultHandlers({ vault, store, lock, revealVaultFile }: HandlerDependencies): HandlersFor<'vault'> {
  return {
    'vault:status': async () => ({ exists: await store.exists(), unlocked: vault.isUnlocked }),
    'vault:create': async ({ password }) => ({ recoveryKey: await vault.create(password) }),
    'vault:unlock': ({ password }) => completed(vault.unlock(password)),
    'vault:recover': async ({ recoveryKey, password }) => ({ recoveryKey: await vault.recover(recoveryKey, password) }),
    'vault:change-password': async ({ currentPassword, newPassword }) => ({
      recoveryKey: await vault.changePassword(currentPassword, newPassword),
    }),
    'vault:lock': () => completed(lock()),
    'vault:reveal-file': () => {
      revealVaultFile();
      return null;
    },
  };
}

function createInventoryHandlers({ vault, prompts }: HandlerDependencies): HandlersFor<'inventory'> {
  return {
    'inventory:read': () => toInventory(vault.read()),
    'inventory:save-host': (input) => completed(vault.update(saveHost(input))),
    'inventory:delete-host': async ({ id }) => {
      const label = vault.read().hosts.find((item) => item.id === id)?.label;
      if (label === undefined || !(await prompts.confirmRemoval(label))) return null;
      return completed(vault.update(deleteHost(id)));
    },
    'inventory:save-key': (input) => completed(vault.update(saveKey(input))),
    'inventory:delete-key': async ({ id }) => {
      const label = vault.read().keys.find((item) => item.id === id)?.label;
      if (label === undefined || !(await prompts.confirmRemoval(label))) return null;
      return completed(vault.update(deleteKey(id)));
    },
    'inventory:import': async () => {
      const directory = await prompts.chooseImportFolder();
      if (directory === null) return null;
      const sources = await readTermiusFolder(directory);
      const { report } = importSources(vault.read(), sources);
      await vault.update((data) => importSources(data, sources).data);
      return report;
    },
  };
}

function createSessionHandlers({ sessions, connector }: HandlerDependencies): HandlersFor<'session' | 'terminal'> {
  return {
    'session:connect': ({ hostId }) => connector.connect(hostId),
    'session:trust': ({ hostId, fingerprint }) => completed(connector.trust(hostId, fingerprint)),
    'session:close': ({ sessionId }) => {
      sessions.close(sessionId);
      return null;
    },
    'terminal:open': ({ sessionId, ...size }) => completed(sessions.openTerminal(sessionId, size)),
    'terminal:write': ({ sessionId, data }) => {
      sessions.write(sessionId, data);
      return null;
    },
    'terminal:resize': ({ sessionId, ...size }) => {
      sessions.resize(sessionId, size);
      return null;
    },
    'terminal:acknowledge': ({ sessionId, bytes }) => {
      sessions.acknowledge(sessionId, bytes);
      return null;
    },
  };
}

function createFileHandlers({ sessions, transfers, prompts }: HandlerDependencies): HandlersFor<'files'> {
  return {
    'files:list': async ({ sessionId, path }) => {
      const sftp = await sessions.files(sessionId);
      const directory = path ?? (await sftp.homeDirectory());
      const entries = await sftp.list(directory);
      return {
        path: directory,
        entries: entries.map(({ name, type, size, modifiedAt }) => ({ name, type, size, modifiedAt: modifiedAt.getTime() })),
      };
    },
    'files:upload': async ({ sessionId, directory }) =>
      completed(transfers.upload({ sessionId, directory, localPaths: await prompts.chooseFiles() })),
    'files:download': ({ sessionId, path }) => completed(transfers.download(sessionId, path)),
    'files:create-directory': async ({ sessionId, path }) => completed((await sessions.files(sessionId)).createDirectory(path)),
    'files:rename': async ({ sessionId, from, to }) => completed((await sessions.files(sessionId)).rename(from, to)),
    'files:delete': async ({ sessionId, path, type }) => {
      if (!(await prompts.confirmDelete(path))) return null;
      const sftp = await sessions.files(sessionId);
      return completed(type === 'directory' ? sftp.deleteEmptyDirectory(path) : sftp.deleteFile(path));
    },
  };
}

export function createRequestHandlers(dependencies: HandlerDependencies): RequestHandlers {
  return {
    ...createVaultHandlers(dependencies),
    ...createInventoryHandlers(dependencies),
    ...createSessionHandlers(dependencies),
    ...createFileHandlers(dependencies),
  };
}
