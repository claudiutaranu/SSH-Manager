import { connect, createServer, type Socket } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';

import { describe, expect, it, onTestFinished } from 'vitest';

import { SessionManager } from '@main/sessions/session-manager.js';
import type { ConnectOptions } from '@main/ssh/ssh-connection.js';
import { hasSshd, startSshd } from '@support/ssh-fixtures.js';

type EndedSession = { sessions: SessionManager; sessionId: string; output: () => string; endings: boolean[] };

async function openTerminalOn(options: ConnectOptions): Promise<EndedSession> {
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
  const sessionId = await sessions.connect(options);
  await sessions.openTerminal(sessionId, { columns: 80, rows: 24 });
  return { sessions, sessionId, output: () => output, endings };
}

async function openTerminal(): Promise<EndedSession> {
  const { host, keys, knownHost } = await startSshd();
  return openTerminalOn({ host, vault: { keys, knownHosts: [knownHost] } });
}

describe.skipIf(!hasSshd)('SessionManager: why a connection ended', () => {
  it('counts "exit" as ended, whatever code it leaves', async () => {
    const { sessions, sessionId, endings } = await openTerminal();

    sessions.write(sessionId, 'exit 3\n');

    await expect.poll(() => endings, { timeout: 5000 }).toEqual([false]);
  });

  it('gives the shell the latest size, also when it changed while the shell was opening', async () => {
    const { host, keys, knownHost } = await startSshd();
    let output = '';
    const sessions = new SessionManager({
      onData: (_sessionId, data) => {
        output += Buffer.from(data).toString();
      },
      onClosed: () => undefined,
    });
    onTestFinished(() => {
      sessions.closeAll();
    });
    const sessionId = await sessions.connect({ host, vault: { keys, knownHosts: [knownHost] } });

    const opening = sessions.openTerminal(sessionId, { columns: 80, rows: 20 });
    sessions.resize(sessionId, { columns: 90, rows: 33 });
    await opening;
    sessions.write(sessionId, 'stty size\n');

    await expect.poll(() => output, { timeout: 5000 }).toContain('33 90');
  });

  it('holds back a program that prints faster than it can be drawn', async () => {
    const { sessions, sessionId, output } = await openTerminal();
    const printed = 30_000_000;
    sessions.write(sessionId, `head -c ${printed} /dev/zero | tr '\\0' x\n`);

    await expect.poll(() => output().length, { timeout: 5000 }).toBeGreaterThan(1_000_000);
    await delay(700);
    const received = output().length;
    expect(received).toBeLessThan(printed / 3);

    sessions.acknowledge(sessionId, received);
    await expect.poll(() => output().length, { timeout: 5000 }).toBeGreaterThan(received);
  });

  it('counts closing the tab as ended', async () => {
    const { sessions, sessionId, endings } = await openTerminal();

    sessions.close(sessionId);

    await expect.poll(() => endings, { timeout: 5000 }).toEqual([false]);
  });

  it('counts a connection that breaks without a word as lost', async () => {
    const { host, keys, knownHost } = await startSshd();
    // Between both sides, so it can break the line as a network does.
    const lines: Socket[] = [];
    const network = createServer((near) => {
      const far = connect(host.port, host.hostname);
      for (const line of [near, far]) lines.push(line.on('error', () => undefined));
      near.pipe(far).pipe(near);
    });
    await new Promise<void>((resolve) => network.listen(0, '127.0.0.1', resolve));
    onTestFinished(() => void network.close());
    const address = network.address();
    if (address === null || typeof address === 'string') throw new Error('Expected a TCP address');
    const { port } = address;
    const { sessions, sessionId, endings } = await openTerminalOn({
      host: { ...host, port },
      vault: { keys, knownHosts: [{ ...knownHost, port }] },
    });
    expect(endings).toEqual([]);

    for (const line of lines) line.destroy();

    await expect.poll(() => endings, { timeout: 5000 }).toEqual([true]);
    expect(() => {
      sessions.write(sessionId, 'x');
    }).toThrow('The connection is closed');
  });
});
