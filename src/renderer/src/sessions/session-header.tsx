import { CodeXml, Columns2, Folder, LayoutGrid, SquareTerminal, X, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { request } from '../app/api-client.js';
import { useEditorStore } from '../editor/editor-store.js';
import { ConfirmDialog } from '../ui/confirm-dialog.js';
import { IconButton } from '../ui/icon-button.js';
import { useSessionStore, type Session } from './session-store.js';

const VIEWS: readonly { view: Session['view']; label: string; icon: LucideIcon }[] = [
  { view: 'terminal', label: 'Terminal', icon: SquareTerminal },
  { view: 'split', label: 'Both', icon: Columns2 },
  { view: 'files', label: 'Files', icon: Folder },
  { view: 'editor', label: 'Editor', icon: CodeXml },
];
const ICON_SIZE = 15;

export function SessionHeader({ active }: { active: Session }): ReactNode {
  const { sessions, page, isGrid, activate, show, toggleGrid, remove } = useSessionStore();
  const { files, closeAll } = useEditorStore();
  const [closing, setClosing] = useState<Session | null>(null);

  const close = ({ id, connectionId }: Session): void => {
    void request('session:close', { sessionId: connectionId });
    closeAll(id);
    remove(id);
  };
  const describeLoss = ({ id, isCopying }: Session): string | null => {
    if (isCopying) return 'Files are still being copied. The one being copied now would be left incomplete.';
    const hasUnsaved = files.some(({ tabId, hasChanges }) => tabId === id && hasChanges);
    return hasUnsaved
      ? 'Files open in its editor have changes that are not saved on the server. They will be lost.'
      : null;
  };

  return (
    <header>
      <div className="tabs" role="tablist" aria-label="Connections">
        {sessions.map((session) => {
          const { id, title, status } = session;
          const isActive = id === active.id && page === 'sessions';
          return (
            <div key={id} className={isActive ? 'tab active' : 'tab'}>
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => {
                  activate(id);
                }}
              >
                <i className={status === 'online' ? 'status online' : 'status'} />
                {title}
              </button>
              <IconButton
                icon={X}
                label={`Close ${title}`}
                onClick={() => {
                  if (describeLoss(session) !== null) setClosing(session);
                  else close(session);
                }}
              />
            </div>
          );
        })}
      </div>
      <div className="views">
        {VIEWS.map(({ view, label, icon: Icon }) => (
          <button
            key={view}
            type="button"
            aria-pressed={!isGrid && active.view === view}
            onClick={() => {
              show(active.id, view);
            }}
          >
            <Icon size={ICON_SIZE} aria-hidden />
            {label}
          </button>
        ))}
        {sessions.length > 1 && (
          <button type="button" aria-pressed={isGrid} onClick={toggleGrid}>
            <LayoutGrid size={ICON_SIZE} aria-hidden />
            All
          </button>
        )}
      </div>
      {closing && (
        <ConfirmDialog
          title={`Close ${closing.title}?`}
          text={describeLoss(closing) ?? 'Nothing will be lost.'}
          action="Close anyway"
          onConfirm={() => {
            close(closing);
            setClosing(null);
          }}
          onClose={() => {
            setClosing(null);
          }}
        />
      )}
    </header>
  );
}
