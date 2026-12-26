import { create } from 'zustand';

import type { HostSummary } from '../../shared/ipc-contract.js';

export type Session = { id: string; host: HostSummary; isClosed: boolean; view: 'terminal' | 'split' | 'files' };

type SessionState = {
  sessions: Session[];
  activeId: string | null;
  add: (id: string, host: HostSummary) => void;
  activate: (id: string) => void;
  show: (id: string, view: Session['view']) => void;
  markClosed: (id: string) => void;
  remove: (id: string) => void;
};

function change(sessions: Session[], id: string, update: Partial<Session>): Session[] {
  return sessions.map((session) => (session.id === id ? { ...session, ...update } : session));
}

export const useSessionStore = create<SessionState>()((set) => ({
  sessions: [],
  activeId: null,
  add: (id, host) => {
    const session: Session = { id, host, isClosed: false, view: 'terminal' };
    set(({ sessions }) => ({ sessions: [...sessions, session], activeId: id }));
  },
  activate: (activeId) => { set({ activeId }); },
  show: (id, view) => { set(({ sessions }) => ({ sessions: change(sessions, id, { view }) })); },
  markClosed: (id) => { set(({ sessions }) => ({ sessions: change(sessions, id, { isClosed: true }) })); },
  remove: (id) => {
    set(({ sessions, activeId }) => {
      const remaining = sessions.filter((session) => session.id !== id);
      return { sessions: remaining, activeId: activeId === id ? (remaining.at(-1)?.id ?? null) : activeId };
    });
  },
}));
