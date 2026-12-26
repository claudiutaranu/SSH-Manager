import { describe, expect, it, onTestFinished } from 'vitest';

import { SessionManager } from '@main/sessions/session-manager.js';
import { hasSshd, startSshd } from '../support/ssh-fixtures.js';

type EndedSession = { sessions: SessionManager; sessionId: string; output: () => string; endings: boolean[] };

async function openTerminal(): Promise<EndedSession> {
  const { host, keys, knownHost } = await startSshd();
  const endings: boolean[] = [];
  let output = '';
  const sessions = new SessionManager({
    onData: (_sessionId, data) => {
      output += Buffer.from(data).toString();
    },
    onClosed: (_sessionId, wasLost) => endings.push(wasLost),
  });
  onTestFinished(() => {
    sessions.closeAll();
  });
  const sessionId = await sessions.connect({ host, vault: { keys, knownHosts: [knownHost] } });
  await sessions.openTerminal(sessionId, { columns: 80, rows: 24 });
  return { sessions, sessionId, output: () => output, endings };
}

describe.skipIf(!hasSshd)('SessionManager: why a connection ended', () => {
  it('counts "exit" as ended, whatever code it leaves', async () => {
    const { sessions, sessionId, endings } = await openTerminal();

    sessions.write(sessionId, 'exit 3\n');

    await expect.poll(() => endings, { timeout: 5000 }).toEqual([false]);
  });

  it('counts closing the tab as ended', async () => {
    const { sessions, sessionId, endings } = await openTerminal();

    sessions.close(sessionId);

    await expect.poll(() => endings, { timeout: 5000 }).toEqual([false]);
  });

  it('counts a connection cut by the server as lost', async () => {
    const { sessions, sessionId, endings } = await openTerminal();

    // The parent of the shell is the server process that holds this connection.
    sessions.write(sessionId, 'kill -9 $PPID\n');

    await expect.poll(() => endings, { timeout: 5000 }).toEqual([true]);
  });
});
