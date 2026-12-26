import { Columns2, Folder, SquareTerminal, X, type LucideIcon } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';

import type { HostSummary } from '../../shared/ipc-contract.js';
import { request } from './api-client.js';
import { FileBrowser } from './file-browser.js';
import { IconButton } from './icon-button.js';
import { useSessionStore, type Session } from './session-store.js';
import { TerminalView } from './terminal-view.js';

const VIEWS: readonly { view: Session['view']; label: string; icon: LucideIcon }[] = [
  { view: 'terminal', label: 'Terminal', icon: SquareTerminal },
  { view: 'split', label: 'Ambele', icon: Columns2 },
  { view: 'files', label: 'Fișiere', icon: Folder },
];
const ICON_SIZE = 15;

type SessionPanelProps = { isActive: boolean; onReconnect: (host: HostSummary) => void; welcome: ReactNode };

export function SessionPanel({ isActive, onReconnect, welcome }: SessionPanelProps): ReactNode {
  const { sessions, activeId, activate, show, markClosed, remove } = useSessionStore();
  const active = sessions.find(({ id }) => id === activeId);

  useEffect(() => window.desktop.subscribe('session:closed', ({ sessionId }) => { markClosed(sessionId); }), [markClosed]);

  const close = (sessionId: string): void => {
    void request('session:close', { sessionId });
    remove(sessionId);
  };

  if (!active) return <main className="panel">{welcome}</main>;

  return (
    <main className="panel">
      <header>
        <div className="tabs" role="tablist">
          {sessions.map(({ id, host, isClosed }) => (
            <div key={id} className={id === activeId ? 'tab active' : 'tab'}>
              <button type="button" role="tab" aria-selected={id === activeId} onClick={() => { activate(id); }}>
                <i className={isClosed ? 'status' : 'status online'} />{host.label}
              </button>
              <IconButton icon={X} label={`Închide ${host.label}`} onClick={() => { close(id); }} />
            </div>
          ))}
        </div>
        <div className="views">
          {VIEWS.map(({ view, label, icon: Icon }) => (
            <button key={view} type="button" aria-pressed={active.view === view} onClick={() => { show(active.id, view); }}>
              <Icon size={ICON_SIZE} aria-hidden />{label}
            </button>
          ))}
        </div>
      </header>
      {sessions.map(({ id, host, isClosed, view }) => (
        <section key={id} className={`session ${view}`} hidden={id !== activeId}>
          {isClosed && (
            <div className="closed-bar" role="status">
              <span>{`Conexiunea cu ${host.label} s-a închis.`}</span>
              <button className="primary" type="button" onClick={() => { remove(id); onReconnect(host); }}>Reconectează</button>
            </div>
          )}
          <TerminalView sessionId={id} view={view} isActive={isActive && id === activeId} />
          <FileBrowser sessionId={id} isVisible={id === activeId && view !== 'terminal'} />
        </section>
      ))}
    </main>
  );
}
