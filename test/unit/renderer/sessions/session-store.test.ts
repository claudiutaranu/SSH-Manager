import { randomUUID } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import type { HostSummary } from '@shared/ipc-contract.js';
import { useSessionStore, type Session } from '@renderer/sessions/session-store.js';

const HOST: HostSummary = {
  id: randomUUID(),
  label: 'web',
  icon: 'server',
  hostname: 'web.example.com',
  port: 22,
  username: 'root',
  groupId: '',
  authentication: 'agent',
  keyId: '',
};

function onlySession(): Session | undefined {
  return useSessionStore.getState().sessions[0];
}

describe('session store', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeId: null });
    useSessionStore.getState().add('first', HOST);
  });

  it('marks a connection that came back by itself, so stray typing can be held back', () => {
    const { markDisconnected, resume } = useSessionStore.getState();
    markDisconnected('first', true);

    expect(resume('first', 'second')).toBe(true);

    expect(onlySession()).toMatchObject({ id: 'first', connectionId: 'second', status: 'online', hasReturned: true });
  });

  it('does not hold back typing when the user reconnected', () => {
    const { markDisconnected, giveUp, resume } = useSessionStore.getState();
    markDisconnected('first', true);
    giveUp('first', null);

    resume('first', 'second');

    expect(onlySession()).toMatchObject({ status: 'online', hasReturned: false });
  });

  it('refuses a second connection for a tab that has one, or is gone', () => {
    const { resume, remove } = useSessionStore.getState();
    expect(resume('first', 'second')).toBe(false);
    remove('first');
    expect(resume('first', 'second')).toBe(false);
  });

  it('numbers tabs of the same host, and uses a free number again', () => {
    const { add, remove } = useSessionStore.getState();
    const titles = (): string[] => useSessionStore.getState().sessions.map(({ title }) => title);
    add('second', HOST);
    add('third', HOST);
    expect(titles()).toEqual(['web', 'web (2)', 'web (3)']);

    remove('second');
    add('fourth', HOST);
    expect(titles()).toEqual(['web', 'web (3)', 'web (2)']);
  });

  it('shows another tab after closing the one on the screen, and leaves the grid with one tab', () => {
    const { add, activate, toggleGrid, remove } = useSessionStore.getState();
    add('second', HOST);
    toggleGrid();
    activate('first');

    remove('first');

    expect(useSessionStore.getState()).toMatchObject({ activeId: 'second', isGrid: false });
    remove('second');
    expect(useSessionStore.getState().activeId).toBeNull();
  });

  it('says why reconnecting stopped, but not once the tab is connected again', () => {
    const { markDisconnected, giveUp, resume } = useSessionStore.getState();
    markDisconnected('first', true);
    giveUp('first', 'Rejected');
    expect(onlySession()).toMatchObject({ status: 'closed', reason: 'Rejected' });

    resume('first', 'second');
    giveUp('first', 'Too late');
    expect(onlySession()).toMatchObject({ status: 'online', reason: null });
  });
});
