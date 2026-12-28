import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { onTestFinished } from 'vitest';

import { Databases } from '@main/database/databases.js';
import { SessionManager } from '@main/sessions/session-manager.js';
import type { DatabaseLoginInput, DatabaseRef } from '@shared/database.js';
import { startSshd } from './ssh-fixtures.js';
import { addHost, createSandbox, PASSWORD } from './vault-fixtures.js';

export type DatabaseSandbox = {
  databases: Databases;
  sessionId: string;
  /** The database that was given. */
  ref: DatabaseRef;
  csvPath: string;
  readVault: () => string;
  /** Another connection to the same server, as after a reconnect. */
  connectAgain: () => Promise<string>;
  loseConnection: () => void;
};

/** Reaches a database through a real SSH server. Everything is closed after the test. */
export async function openDatabases(login: DatabaseLoginInput | null): Promise<DatabaseSandbox> {
  const { host, keys, knownHost } = await startSshd();
  const { open } = await createSandbox();
  const vault = await open();
  await vault.create(PASSWORD);
  await vault.update((data) => addHost(host)({ ...data, keys }));
  const sessions = new SessionManager({
    onData: () => undefined,
    onClosed: (closedId) => void databases.close(closedId),
  });
  const connectAgain = (): Promise<string> => sessions.connect({ host, vault: { keys, knownHosts: [knownHost] } });
  const sessionId = await connectAgain();
  const directory = await mkdtemp(join(tmpdir(), 'csv-'));
  const csvPath = join(directory, 'out.csv');
  const databases = new Databases({
    vault,
    sessions,
    prompts: { chooseExportLocation: () => Promise.resolve(csvPath) },
  });
  onTestFinished(async () => {
    await databases.close(sessionId);
    sessions.closeAll();
    await rm(directory, { recursive: true, force: true });
  });
  const loginId = login ? await databases.saveLogin(sessionId, login) : '';
  return {
    databases,
    connectAgain,
    loseConnection: () => {
      sessions.close(sessionId);
    },
    sessionId,
    ref: { sessionId, loginId },
    csvPath,
    readVault: () => JSON.stringify(vault.read()),
  };
}
