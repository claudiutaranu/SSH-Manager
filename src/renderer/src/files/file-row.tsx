import { File, FileSymlink, Folder, FolderSymlink } from 'lucide-react';
import type { DragEvent, ReactNode } from 'react';

import { formatPermissions, kindOf } from '@shared/file-list.js';
import type { FileEntry } from '@shared/ipc-contract.js';
import { isMac } from '../app/platform.js';
import { formatDate, formatSize } from './file-paths.js';

type FileRowProps = {
  entry: FileEntry;
  isSelected: boolean;
  onSelect: (isAdding: boolean) => void;
  onOpen: () => void;
  onDragStart: (event: DragEvent) => void;
  actions?: ReactNode;
};

const ICON_SIZE = 17;

function EntryIcon({ type, resolvedType }: Pick<FileEntry, 'type' | 'resolvedType'>): ReactNode {
  const isDirectory = resolvedType === 'directory';
  if (type === 'link') {
    return isDirectory ? <FolderSymlink size={ICON_SIZE} aria-hidden /> : <FileSymlink size={ICON_SIZE} aria-hidden />;
  }
  return isDirectory ? <Folder size={ICON_SIZE} aria-hidden /> : <File size={ICON_SIZE} aria-hidden />;
}

/** Works like Finder: a click selects, a double click or Enter opens. */
export function FileRow({ entry, isSelected, onSelect, onOpen, onDragStart, actions }: FileRowProps): ReactNode {
  const { name, type, resolvedType, size, modifiedAt } = entry;

  return (
    <tr className={resolvedType} aria-selected={isSelected} draggable onDragStart={onDragStart} onDoubleClick={onOpen}>
      <td className="name" title={name}>
        <button
          type="button"
          onClick={(event) => {
            onSelect(isMac ? event.metaKey : event.ctrlKey);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            onOpen();
          }}
        >
          <EntryIcon type={type} resolvedType={resolvedType} />
          <span>{name}</span>
          <small>{formatPermissions(entry)}</small>
        </button>
      </td>
      <td className="date">{formatDate(modifiedAt)}</td>
      <td className="size">{resolvedType === 'directory' ? '–' : formatSize(size)}</td>
      <td className="kind">
        <span>{kindOf(entry)}</span>
        {actions !== undefined && <div className="row-actions">{actions}</div>}
      </td>
    </tr>
  );
}
