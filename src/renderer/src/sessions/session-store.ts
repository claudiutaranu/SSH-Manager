import { create } from 'zustand';

import type { HostSummary } from '@shared/ipc-contract.js';

export type Session = {
  /** Names the tab, and stays the same when it reconnects. */
  id: string;
  /** Names the connection in the main process. Every reconnect gets a new one. */
  connectionId: string;
  host: HostSummary;
  title: string;
  /** Lost connections are tried again on their own; closed ones wait for the user. */
  status: 'online' | 'lost' | 'closed';
  /** Why reconnecting was given up. */
  reason: string | null;
  view: 'terminal' | 'split' | 'files' | 'editor' | 'database';
  /** It came back on its own, so what the user is typing may be meant for the shell that is gone. */
  hasReturned: boolean;
  isCopying: boolean;
};
type Page = 'sessions' | 'keys';

type SessionState = {
  sessions: Session[];
  activeId: string | null;
  page: Page;
  /** Shows every terminal at once, with one command line for all of them. */
  isGrid: boolean;
  add: (connectionId: string, host: HostSummary) => void;
  activate: (id: string) => void;
  openPage: (page: Page) => void;
  toggleGrid: () => void;
  show: (id: string, view: Session['view']) => void;
  markDisconnected: (connectionId: string, wasLost: boolean) => void;
  /** False when the tab is gone or already connected, so the new connection is not needed. */
  resume: (id: string, connectionId: string) => boolean;
  giveUp: (id: string, reason: string | null) => void;
  markCopying: (id: string, isCopying: boolean) => void;
  remove: (id: string) => void;
};

/** Tells apart tabs of the same host: "wms", "wms (2)", "wms (3)". */
function createTitle(sessions: Session[], { label }: HostSummary): string {
  const titles = new Set(sessions.map(({ title }) => title));
  let title = label;
  for (let number = 2; titles.has(title); number += 1) title = `${label} (${number})`;
  return title;
}

function change(sessions: Session[], id: string, update: Partial<Session>): Session[] {
  return sessions.map((session) => (session.id === id ? { ...session, ...update } : session));
}

export function selectOnline(sessions: Session[]): Session[] {
  return sessions.filter(({ status }) => status === 'online');
}

export const useSessionStore = create<SessionState>()((set, get) => ({
  sessions: [],
  activeId: null,
  page: 'sessions',
  isGrid: false,
  add: (connectionId, host) => {
    set(({ sessions }) => {
      const title = createTitle(sessions, host);
      const session: Session = {
        id: connectionId,
        connectionId,
        host,
        title,
        status: 'online',
        reason: null,
        view: 'terminal',
        hasReturned: false,
        isCopying: false,
      };
      return { sessions: [...sessions, session], activeId: connectionId, page: 'sessions' };
    });
  },
  activate: (activeId) => {
    set({ activeId, page: 'sessions' });
  },
  openPage: (page) => {
    set({ page });
  },
  toggleGrid: () => {
    set(({ isGrid }) => ({ isGrid: !isGrid, page: 'sessions' }));
  },
  show: (id, view) => {
    set(({ sessions }) => ({ sessions: change(sessions, id, { view }), isGrid: false, page: 'sessions' }));
  },
  markDisconnected: (connectionId, wasLost) => {
    set(({ sessions }) => ({
      sessions: sessions.map((session) =>
        session.connectionId === connectionId
          ? { ...session, status: wasLost ? 'lost' : 'closed', reason: null }
          : session,
      ),
    }));
  },
  resume: (id, connectionId) => {
    const session = get().sessions.find((candidate) => candidate.id === id);
    if (!session || session.status === 'online') return false;
    set(({ sessions }) => ({
      sessions: change(sessions, id, {
        connectionId,
        status: 'online',
        reason: null,
        hasReturned: session.status === 'lost',
      }),
    }));
    return true;
  },
  giveUp: (id, reason) => {
    set(({ sessions }) => ({
      sessions: sessions.map((session) =>
        session.id === id && session.status === 'lost' ? { ...session, status: 'closed', reason } : session,
      ),
    }));
  },
  markCopying: (id, isCopying) => {
    set(({ sessions }) => ({ sessions: change(sessions, id, { isCopying }) }));
  },
  remove: (id) => {
    set(({ sessions, activeId, isGrid }) => {
      const remaining = sessions.filter((session) => session.id !== id);
      return {
        sessions: remaining,
        activeId: activeId === id ? (remaining.at(-1)?.id ?? null) : activeId,
        isGrid: isGrid && remaining.length > 1,
      };
    });
  },
}));
