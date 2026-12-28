import { act, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { ConnectionNotice } from '@renderer/sessions/connection-notice.js';
import { useSessionStore } from '@renderer/sessions/session-store.js';
import { installDesktop } from '../support/fake-desktop.js';
import { sampleHost } from '../support/samples.js';
import { show } from '../support/show.js';

function Notice({ isUnlocked = true }: { isUnlocked?: boolean }): ReactNode {
  const [session] = useSessionStore((state) => state.sessions);
  return session && <ConnectionNotice session={session} isUnlocked={isUnlocked} onReconnect={vi.fn()} />;
}

const unreachable = (): never => {
  throw new RequestError('UNREACHABLE', 'no answer');
};
const waitFor = (milliseconds: number): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds);
  });
const status = (): string | undefined => useSessionStore.getState().sessions[0]?.status;

describe('ConnectionNotice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useSessionStore.getState().add('s1', sampleHost('web'));
    useSessionStore.getState().markDisconnected('s1', true);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('tries again, each time a little later, until the server answers', async () => {
    const desktop = installDesktop({ 'session:connect': unreachable });
    show(<Notice />);

    await waitFor(1000);
    expect(desktop.requestsTo('session:connect')).toHaveLength(1);
    await waitFor(2900);
    expect(desktop.requestsTo('session:connect')).toHaveLength(1);
    await waitFor(200);
    expect(desktop.requestsTo('session:connect')).toHaveLength(2);

    desktop.answer({ 'session:connect': () => ({ status: 'connected', sessionId: 's2' }) });
    await waitFor(10_000);
    expect(useSessionStore.getState().sessions).toMatchObject([{ status: 'online', connectionId: 's2' }]);
  });

  it('stops at a rejected password, which could get this computer blocked', async () => {
    const desktop = installDesktop({
      'session:connect': () => {
        throw new RequestError('AUTHENTICATION_FAILED', 'no');
      },
    });
    show(<Notice />);

    await waitFor(200_000);

    expect(desktop.requestsTo('session:connect')).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toContain('rejected the username, password or key');
  });

  it('never accepts another server key on its own', async () => {
    const desktop = installDesktop({
      'session:connect': () => ({ status: 'untrusted', reason: 'changed', fingerprint: 'SHA256:x' }),
    });
    show(<Notice />);

    await waitFor(200_000);

    expect(desktop.requestsTo('session:connect')).toHaveLength(1);
    expect(desktop.requestsTo('session:trust')).toEqual([]);
    expect(status()).toBe('closed');
  });

  it('waits while the app is locked', async () => {
    const desktop = installDesktop({ 'session:connect': unreachable });
    show(<Notice isUnlocked={false} />);

    await waitFor(200_000);

    expect(desktop.requestsTo('session:connect')).toEqual([]);
  });

  it('closes a connection that arrives after the user stopped waiting', async () => {
    const connected = Promise.withResolvers<{ status: 'connected'; sessionId: string }>();
    const desktop = installDesktop({ 'session:connect': () => connected.promise, 'session:close': () => null });
    show(<Notice />);
    await waitFor(1000);

    act(() => {
      screen.getByRole('button', { name: 'Stop trying' }).click();
    });
    connected.resolve({ status: 'connected', sessionId: 'late' });
    await waitFor(0);

    expect(status()).toBe('closed');
    expect(desktop.requestsTo('session:close')).toEqual([{ sessionId: 'late' }]);
  });
});
