import { useEffect, type ReactNode } from 'react';

import type { Inventory } from '@shared/ipc-contract.js';
import { DatabasePanel } from '../database/database-panel.js';
import { EditorPanel } from '../editor/editor-panel.js';
import { useEditorStore } from '../editor/editor-store.js';
import { FileBrowser } from '../files/file-browser.js';
import { KeysPage } from '../keys/keys-page.js';
import { BroadcastBar } from './broadcast-bar.js';
import { ConnectionNotice } from './connection-notice.js';
import { SessionHeader } from './session-header.js';
import { useSessionStore, type Session } from './session-store.js';
import { TerminalView } from './terminal-view.js';

const VIEWS_WITH_FILES = new Set<Session['view']>(['split', 'files', 'editor']);
const TWO_COLUMNS_UP_TO = 4;

type SessionPanelProps = {
  isActive: boolean;
  inventory: Inventory;
  onReconnect: (session: Session) => void;
  welcome: ReactNode;
};

export function SessionPanel({ isActive, inventory, onReconnect, welcome }: SessionPanelProps): ReactNode {
  const { sessions, activeId, page, isGrid, activate, show, markDisconnected, markCopying } = useSessionStore();
  const openFile = useEditorStore((state) => state.open);
  const active = sessions.find(({ id }) => id === activeId);
  const showsSessions = page === 'sessions';
  const columns = sessions.length <= TWO_COLUMNS_UP_TO ? 'two' : 'three';

  useEffect(
    () =>
      window.desktop.subscribe('session:closed', ({ sessionId, wasLost }) => {
        markDisconnected(sessionId, wasLost);
      }),
    [markDisconnected],
  );

  return (
    <main className={active ? 'panel' : 'panel empty-panel'}>
      {active && <SessionHeader active={active} />}
      {!showsSessions && <KeysPage inventory={inventory} />}
      {!active && showsSessions && welcome}
      {/* Kept mounted behind other pages, so terminals lose neither their text nor their size. */}
      <div className={isGrid ? `sessions grid ${columns}` : 'sessions'} hidden={!active || !showsSessions}>
        {sessions.map((session) => {
          const { id, connectionId, host, title, status, view, hasReturned } = session;
          const isCurrent = id === activeId;
          const isFocused = isActive && isCurrent && showsSessions;
          const shownView = isGrid ? 'terminal' : view;
          return (
            <section
              key={id}
              className={`session view-${shownView}${isCurrent ? ' current' : ''}`}
              hidden={!isGrid && !isCurrent}
              onFocus={() => {
                if (!isCurrent) activate(id);
              }}
            >
              {isGrid && (
                <h2 className="tile-title">
                  <i className={status === 'online' ? 'status online' : 'status'} />
                  {title}
                  <small>{`${host.username}@${host.hostname}`}</small>
                </h2>
              )}
              <ConnectionNotice
                session={session}
                isUnlocked={isActive}
                onReconnect={() => {
                  onReconnect(session);
                }}
              />
              <TerminalView
                connectionId={connectionId}
                isOnline={status === 'online'}
                hasReturned={hasReturned}
                isVisible={shownView === 'terminal' || shownView === 'split'}
                isActive={isFocused}
              />
              <FileBrowser
                sessionId={connectionId}
                title={title}
                isVisible={isCurrent && VIEWS_WITH_FILES.has(shownView)}
                hasComputerPane={shownView === 'files'}
                onCopying={(isCopying) => {
                  markCopying(id, isCopying);
                }}
                onEdit={(path) => {
                  openFile(id, path);
                  show(id, 'editor');
                }}
              />
              <EditorPanel
                tabId={id}
                connectionId={connectionId}
                isVisible={shownView === 'editor'}
                isActive={isFocused}
              />
              <DatabasePanel
                serverName={title}
                source={{ tabId: id, sessionId: connectionId }}
                isVisible={shownView === 'database'}
                isActive={isFocused}
              />
            </section>
          );
        })}
      </div>
      {active && isGrid && showsSessions && <BroadcastBar sessions={sessions} />}
    </main>
  );
}
