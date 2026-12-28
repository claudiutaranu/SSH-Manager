import { ArrowDown, ArrowUp, CornerLeftUp } from 'lucide-react';
import type { DragEvent, ReactNode } from 'react';

import type { SortColumn } from '@shared/file-list.js';
import type { FileEntry } from '@shared/ipc-contract.js';
import { joinPath, parentOf } from './file-paths.js';
import { FileRow } from './file-row.js';
import type { Pane } from './use-pane.js';
import { useVisibleRows } from './use-visible-rows.js';

const COLUMNS: readonly { column: SortColumn; label: string; className: string }[] = [
  { column: 'name', label: 'Name', className: 'name' },
  { column: 'modifiedAt', label: 'Modified', className: 'date' },
  { column: 'size', label: 'Size', className: 'size' },
  { column: 'kind', label: 'Kind', className: 'kind' },
];
const ICON_SIZE = 13;

type FileTableProps = {
  pane: Pane;
  path: string;
  onDragStart: (event: DragEvent) => void;
  onOpenFile?: (entry: FileEntry) => void;
  renderActions?: (entry: FileEntry) => ReactNode;
};

function SpaceRow({ height }: { height: number }): ReactNode {
  return (
    <tr className="space" aria-hidden>
      <td colSpan={COLUMNS.length} style={{ height }} />
    </tr>
  );
}

export function FileTable({ pane, path, onDragStart, onOpenFile, renderActions }: FileTableProps): ReactNode {
  const { entries, selected, filter } = pane;
  const { sort } = filter;
  const parent = parentOf(path);
  const { scrollRef, first, end, spaceAbove, spaceBelow } = useVisibleRows(entries.length);
  const selectedNames = new Set(selected.map(({ name }) => name));

  return (
    <div className="file-list" ref={scrollRef}>
      <table aria-rowcount={entries.length}>
        <thead>
          <tr>
            {COLUMNS.map(({ column, label, className }) => (
              <th
                key={column}
                className={className}
                aria-sort={sort.column !== column ? 'none' : sort.isDescending ? 'descending' : 'ascending'}
              >
                <button
                  type="button"
                  onClick={() => {
                    pane.sortBy(column);
                  }}
                >
                  {label}
                  {sort.column === column &&
                    (sort.isDescending ? (
                      <ArrowDown size={ICON_SIZE} aria-hidden />
                    ) : (
                      <ArrowUp size={ICON_SIZE} aria-hidden />
                    ))}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {parent !== null && (
            <tr className="parent">
              <td className="name" colSpan={COLUMNS.length}>
                <button
                  type="button"
                  aria-label="Parent folder"
                  onClick={() => {
                    pane.open(parent);
                  }}
                >
                  <CornerLeftUp size={16} aria-hidden />
                  <span>..</span>
                </button>
              </td>
            </tr>
          )}
          {spaceAbove > 0 && <SpaceRow height={spaceAbove} />}
          {entries.slice(first, end).map((entry) => {
            const isSelected = selectedNames.has(entry.name);
            return (
              <FileRow
                key={entry.name}
                entry={entry}
                isSelected={isSelected}
                onSelect={(isAdding) => {
                  pane.select(entry.name, isAdding);
                }}
                onOpen={() => {
                  if (entry.resolvedType === 'directory') pane.open(joinPath(path, entry.name));
                  else if (entry.resolvedType === 'file') onOpenFile?.(entry);
                }}
                onDragStart={(event) => {
                  // Dragging something else than the selection drags just that.
                  if (!isSelected) pane.select(entry.name, false);
                  onDragStart(event);
                }}
                actions={renderActions?.(entry)}
              />
            );
          })}
          {spaceBelow > 0 && <SpaceRow height={spaceBelow} />}
        </tbody>
      </table>
      {!pane.isLoading && entries.length === 0 && (
        <p className="empty">{filter.text === '' ? 'Empty folder.' : 'Nothing matches the filter.'}</p>
      )}
    </div>
  );
}
