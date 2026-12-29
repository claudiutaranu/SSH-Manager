import { join } from 'node:path';

import { app, clipboard, dialog, shell, systemPreferences } from 'electron';

import type { EventMap, EventName } from '@shared/ipc-contract.js';
import { startAutoLock } from './app/auto-lock.js';
import { Connector } from './sessions/connector.js';
import { FilesBeingWritten } from './remote-files/files-being-written.js';
import { FileTransfers } from './remote-files/file-transfers.js';
import { registerIpcRoutes } from './ipc/ipc-router.js';
import { watchNetwork } from './app/network-status.js';
import { createMainWindow, loadPage } from './app/main-window.js';
import { reservePageScheme } from './app/page-protocol.js';
import { deviceSecurity } from './app/device-security.js';
import { Prompts } from './app/prompts.js';
import { Databases } from './database/databases.js';
import { ImportSession } from './import/import-session.js';
import { KeyCatalog } from './inventory/key-catalog.js';
import { createRequestHandlers } from './ipc/request-handlers.js';
import { ShareFiles } from './share/share-files.js';
import { SessionManager } from './sessions/session-manager.js';
import { QuickUnlock } from './vault/quick-unlock.js';
import { createVault } from './vault/create-vault-service.js';

const MAX_BACKUPS = 20;

async function start(): Promise<void> {
  if (process.platform === 'darwin') {
    // A held key must repeat, as in every terminal, instead of offering accents. Only for this app.
    systemPreferences.setUserDefault('ApplePressAndHoldEnabled', 'boolean', false);
  }
  reservePageScheme();
  await app.whenReady();
  const dataDirectory = app.getPath('userData');
  const filePath = join(dataDirectory, 'main.vault.json');
  const { vault, store, crypto } = await createVault({
    filePath,
    backupDirectory: join(dataDirectory, 'backups'),
    maxBackups: MAX_BACKUPS,
  });

  const window = createMainWindow();
  const emit = <E extends EventName>(event: E, payload: EventMap[E]): void => {
    if (!window.isDestroyed()) window.webContents.send(event, payload);
  };
  const sessions = new SessionManager({
    onData: (sessionId, data) => {
      emit('terminal:data', { sessionId, data });
    },
    onClosed: (sessionId, wasLost) => {
      void databases.close(sessionId);
      emit('session:closed', { sessionId, wasLost });
    },
  });
  const prompts = new Prompts(window, () => {
    vault.assertUnlocked();
  });
  const databases = new Databases({ vault, sessions, prompts });
  const files = new FilesBeingWritten();
  const transfers = new FileTransfers({
    sessions,
    files,
    prompts,
    reportProgress: (progress) => {
      emit('transfer:progress', progress);
    },
  });
  const connector = new Connector({
    vault,
    sessions,
    agentSocket: () => process.env.SSH_AUTH_SOCK,
    reportStep: (hostId, step) => {
      emit('session:progress', { hostId, step });
    },
  });
  const catalog = new KeyCatalog();
  const imports = new ImportSession({ vault, catalog });
  const shares = new ShareFiles({ vault, crypto, prompts, imports });
  const quickUnlock = new QuickUnlock({
    vault,
    device: deviceSecurity,
    filePath: join(dataDirectory, 'touch-id.json'),
  });
  const lock = async (): Promise<void> => {
    if (!vault.isUnlocked) return;
    imports.clear();
    await vault.lock();
    emit('vault:locked', null);
  };
  const revealVaultFile = (): void => {
    shell.showItemInFolder(filePath);
  };
  const handlers = createRequestHandlers({
    vault,
    store,
    sessions,
    connector,
    transfers,
    files,
    prompts,
    catalog,
    imports,
    shares,
    databases,
    quickUnlock,
    lock,
    revealVaultFile,
    copyText: (text) => clipboard.writeText(text),
  });
  registerIpcRoutes({ page: window.webContents, vault, handlers, transfers });

  const stopAutoLock = startAutoLock(() => {
    void lock();
  });
  const stopNetworkWatch = watchNetwork((hasNetwork) => {
    emit('network:status', { hasNetwork });
  });
  app.on('second-instance', () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  window.webContents.on('will-prevent-unload', (event) => {
    if (prompts.confirmDiscard()) event.preventDefault();
  });
  window.on('closed', () => {
    stopAutoLock();
    stopNetworkWatch();
    app.quit();
  });
  let hasCleanedUp = false;
  app.on('will-quit', (event) => {
    if (hasCleanedUp) return;
    // Half of a copied file and long queries are removed through the connections, so those go last.
    event.preventDefault();
    void Promise.all([transfers.finishAll(), databases.closeAll()]).finally(() => {
      hasCleanedUp = true;
      sessions.closeAll();
      // Electron ignores this while it is still telling everyone that it is about to quit.
      setImmediate(() => {
        app.quit();
      });
    });
  });
  await loadPage(window);
}

// Two running copies would overwrite each other's changes to the vault.
if (app.requestSingleInstanceLock()) {
  start().catch((error: unknown) => {
    dialog.showErrorBox('SSH Manager could not start', error instanceof Error ? error.message : 'Unknown error');
    app.exit(1);
  });
} else {
  app.quit();
}
