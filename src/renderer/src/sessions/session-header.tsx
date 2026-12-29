import { CodeXml, Columns2, Database, Folder, LayoutGrid, SquareTerminal, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { request } from '../api/api-client.js';
import { useUnsavedStore } from '../database/unsaved-changes.js';
import { useEditorStore } from '../editor/editor-store.js';
import { ConfirmDialog } from '../ui/confirm-dialog.js';
import { IconButton } from '../ui/icon-button.js';
import { Switch, type SwitchOption } from '../ui/switch.js';
import { useSessionStore, type Session } from './session-store.js';

const VIEWS: readonly SwitchOption<Session['view']>[] = [
  { value: 'terminal', label: 'Terminal', icon: SquareTerminal },
  { value: 'split', label: 'Both', icon: Columns2 },
  { value: 'files', label: 'Files', icon: Folder },
  { value: 'editor', label: 'Editor', icon: CodeXml },
  { value: 'database', label: 'Database', icon: Database },
];
const ICON_SIZE = 15;

export function SessionHeader({ active }: { active: Session }): ReactNode {
  const { sessions, page, isGrid, activate, show, toggleGrid, remove } = useSessionStore();
  const { files, closeAll } = useEditorStore();
  const unsavedChanges = useUnsavedStore((state) => state.places);
  const [closing, setClosing] = useState<Session | null>(null);

  const activeId = active.id;
  const tabsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // With many connections the tab may be outside of the visible part.
    tabsRef.current?.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);

  const close = ({ id, connectionId }: Session): void => {
    void request('session:close', { sessionId: connectionId });
    closeAll(id);
    remove(id);
  };
  const describeLoss = ({ id, isCopying }: Session): string | null => {
    if (isCopying) return 'Files are still being copied. Closing stops that.';
    if (unsavedChanges.some(({ tabId }) => tabId === id)) {
      return 'Changes that are not saved in the database will be lost.';
    }
    const hasUnsaved = files.some(({ tabId, hasChanges }) => tabId === id && hasChanges);
    return hasUnsaved
      ? 'Files open in its editor have changes that are not saved on the server. They will be lost.'
      : null;
  };

  return (
    <header>
      <div className="tabs" role="tablist" aria-label="Connections" ref={tabsRef}>
        {sessions.map((session) => {
          const { id, title, status } = session;
          const isActive = id === active.id && page === 'sessions';
          return (
            <div key={id} className={isActive ? 'tab active' : 'tab'}>
              <button
                type="button"
                role="tab"
                title={title}
                aria-selected={isActive}
                onClick={() => {
                  activate(id);
                }}
              >
                <i className={status === 'online' ? 'status online' : 'status'} />
                <span>{title}</span>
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
      <Switch
        label="View"
        options={VIEWS}
        value={isGrid ? null : active.view}
        onChange={(view) => {
          show(active.id, view);
        }}
      >
        {sessions.length > 1 && (
          <button type="button" aria-pressed={isGrid} onClick={toggleGrid}>
            <LayoutGrid size={ICON_SIZE} aria-hidden />
            All
          </button>
        )}
      </Switch>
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
