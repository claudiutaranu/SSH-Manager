import { join } from 'node:path';

import { app, dialog, shell } from 'electron';

import type { EventMap, EventName } from '../shared/ipc-contract.js';
import { startAutoLock } from './app/auto-lock.js';
import { Connector } from './app/connector.js';
import { FileTransfers } from './app/file-transfers.js';
import { registerIpcRoutes } from './app/ipc-router.js';
import { createMainWindow, loadPage } from './app/main-window.js';
import { Prompts } from './app/prompts.js';
import { createRequestHandlers } from './app/request-handlers.js';
import { SessionManager } from './app/session-manager.js';
import { createVault } from './vault/create-vault-service.js';

const MAX_BACKUPS = 20;

async function start(): Promise<void> {
  await app.whenReady();
  const dataDirectory = app.getPath('userData');
  const filePath = join(dataDirectory, 'main.vault.json');
  const { vault, store } = await createVault({
    filePath,
    backupDirectory: join(dataDirectory, 'backups'),
    maxBackups: MAX_BACKUPS,
  });

  const window = createMainWindow();
  const emit = <E extends EventName>(event: E, payload: EventMap[E]): void => {
    if (!window.isDestroyed()) window.webContents.send(event, payload);
  };
  const sessions = new SessionManager({
    onData: (sessionId, data) => { emit('terminal:data', { sessionId, data }); },
    onClosed: (sessionId) => { emit('session:closed', { sessionId }); },
  });
  const prompts = new Prompts(window);
  const transfers = new FileTransfers({
    sessions,
    prompts,
    reportProgress: (progress) => { emit('transfer:progress', progress); },
  });
  const connector = new Connector({ vault, sessions, agentSocket: () => process.env.SSH_AUTH_SOCK });
  const lock = async (): Promise<void> => {
    if (!vault.isUnlocked) return;
    await vault.lock();
    emit('vault:locked', null);
  };
  const revealVaultFile = (): void => { shell.showItemInFolder(filePath); };
  const handlers = createRequestHandlers({
    vault, store, sessions, connector, transfers, prompts, lock, revealVaultFile,
  });
  registerIpcRoutes({ page: window.webContents, vault, handlers, transfers });

  const stopAutoLock = startAutoLock(() => { void lock(); });
  app.on('second-instance', () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  window.on('closed', () => {
    stopAutoLock();
    sessions.closeAll();
    app.quit();
  });
  await loadPage(window);
}

// Two running copies would overwrite each other's changes to the vault.
if (app.requestSingleInstanceLock()) {
  start().catch((error: unknown) => {
    dialog.showErrorBox('SSH Manager nu a putut porni', error instanceof Error ? error.message : 'Eroare necunoscută');
    app.exit(1);
  });
} else {
  app.quit();
}
