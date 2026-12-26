import { Eye, EyeOff, RefreshCw, Search, type LucideIcon } from 'lucide-react';
import { useState, type DragEvent, type ReactNode } from 'react';

import type { FileEntry } from '@shared/ipc-contract.js';
import { describeError } from '../app/error-messages.js';
import { IconButton } from '../ui/icon-button.js';
import { FileTable } from './file-table.js';
import { toBreadcrumbs } from './file-paths.js';
import type { Pane } from './use-pane.js';

const DRAG_TYPE = 'application/x-ssh-manager-files';
const ICON_SIZE = 16;

type FilePaneProps = {
  /** Also marks what is dragged, so a pane does not accept its own files. */
  side: 'computer' | 'server';
  title: string;
  icon: LucideIcon;
  pane: Pane;
  tools: ReactNode;
  renderActions?: (entry: FileEntry) => ReactNode;
  /** Double-click or Enter on a file. */
  onOpenFile?: (entry: FileEntry) => void;
  /** Files dragged here from the other pane. */
  onReceive?: () => void;
  /** Files dragged here from another app, such as Finder. */
  onDropFiles?: (files: File[]) => void;
};

export function FilePane(props: FilePaneProps): ReactNode {
  const { side, title, icon: Icon, pane, tools, renderActions, onOpenFile, onReceive, onDropFiles } = props;
  const { path, filter } = pane;
  const [isDropTarget, setIsDropTarget] = useState(false);

  // The browser reveals only the types while dragging, so the side is part of the type.
  const accepts = ({ dataTransfer: { types } }: DragEvent): boolean => {
    const isFromOtherPane = types.some((type) => type.startsWith(DRAG_TYPE)) && !types.includes(`${DRAG_TYPE}-${side}`);
    return (isFromOtherPane && onReceive !== undefined) || (types.includes('Files') && onDropFiles !== undefined);
  };

  return (
    <section
      className={isDropTarget ? 'file-pane drop-target' : 'file-pane'}
      aria-label={title}
      onDragOver={(event) => {
        if (!accepts(event)) return;
        event.preventDefault();
        setIsDropTarget(true);
      }}
      onDragLeave={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setIsDropTarget(false);
      }}
      onDrop={(event) => {
        setIsDropTarget(false);
        if (!accepts(event)) return;
        event.preventDefault();
        const files = [...event.dataTransfer.files];
        if (files.length > 0) onDropFiles?.(files);
        else onReceive?.();
      }}
    >
      <header>
        <Icon size={ICON_SIZE} aria-hidden />
        <h3>{title}</h3>
        <label className="file-filter">
          <Search size={14} aria-hidden />
          <input
            aria-label={`Filter ${title}`}
            placeholder="Filter"
            value={filter.text}
            onChange={(event) => {
              pane.changeFilter({ text: event.target.value });
            }}
          />
        </label>
        {tools}
      </header>
      <div className="file-path">
        <ol aria-label="Path">
          {toBreadcrumbs(path ?? '/').map((crumb) => (
            <li key={crumb.path}>
              <button
                type="button"
                onClick={() => {
                  pane.open(crumb.path);
                }}
              >
                {crumb.label}
              </button>
            </li>
          ))}
        </ol>
        <IconButton
          icon={filter.showsHidden ? Eye : EyeOff}
          label={filter.showsHidden ? 'Hide hidden files' : 'Show hidden files'}
          onClick={() => {
            pane.changeFilter({ showsHidden: !filter.showsHidden });
          }}
        />
        <IconButton icon={RefreshCw} label="Refresh" onClick={() => void pane.refresh()} />
      </div>
      {pane.error && (
        <p className="error" role="alert">
          {describeError(pane.error)}
        </p>
      )}
      {path !== null && (
        <FileTable
          pane={pane}
          path={path}
          onDragStart={(event) => {
            event.dataTransfer.setData(`${DRAG_TYPE}-${side}`, '');
            event.dataTransfer.effectAllowed = 'copy';
          }}
          {...(renderActions && { renderActions })}
          {...(onOpenFile && { onOpenFile })}
        />
      )}
    </section>
  );
}
