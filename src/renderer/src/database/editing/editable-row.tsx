import { Pencil, Plus, Trash2, type LucideIcon } from 'lucide-react';
import { memo, useEffect, useRef, type ReactNode } from 'react';
import { useStore } from 'zustand';

import type { DatabaseCell } from '@shared/database.js';
import { CellInput } from './cell-input.js';
import type { EditingStore, OpenEditor } from './editing-store.js';
import type { GridColumn, GridRow } from './grid-rows.js';
import type { CellEdit } from './table-edits.js';

type EditableRowProps = {
  store: EditingStore;
  row: GridRow;
  columns: readonly GridColumn[];
  /** Counted from 1, only to call it something. */
  position: number;
  /** The one cell that the Tab key reaches, or null when it is in another row. */
  reachableColumn: string | null;
};

const ICON_SIZE = 13;
const MAX_TITLE_LENGTH = 300;
const MARKS: Readonly<Record<'changed' | 'new' | 'deleted', { icon: LucideIcon; label: string }>> = {
  changed: { icon: Pencil, label: 'Changed' },
  new: { icon: Plus, label: 'New' },
  deleted: { icon: Trash2, label: 'Will be deleted' },
};

function describeValue(value: DatabaseCell): string {
  if (value === null) return 'NULL';
  if (value === '') return 'empty text';
  return value.length > MAX_TITLE_LENGTH ? `${value.slice(0, MAX_TITLE_LENGTH)}…` : value;
}

function describeEdit({ before }: CellEdit, loaded: DatabaseCell): string {
  const old = `Before: ${describeValue(before)}`;
  return loaded === before ? old : `${old}\nNow in the database: ${describeValue(loaded)}`;
}

type CellProps = { row: GridRow; column: GridColumn; edit: CellEdit | undefined };

function CellText({ row, column: { name, details }, edit }: CellProps): ReactNode {
  const value = edit ? edit.after : row.values.get(name);
  if (value === null) return <em>NULL</em>;
  if (value !== undefined) return value;
  const isFilledIn = details === null || details.hasDefault || details.isNullable || !details.isEditable;
  return <em>{isFilledIn ? 'default' : 'needs a value'}</em>;
}

type EditableCellProps = CellProps & { store: EditingStore; editor: OpenEditor | null; isReachable: boolean };

function EditableCell({ store, row, column, edit, editor, isReachable }: EditableCellProps): ReactNode {
  const { keep, cancel, enlarge } = store.getState();
  const classes = [column.isNumber && 'number', edit && 'changed', editor && 'editing'].filter(Boolean);
  return (
    <td
      role="gridcell"
      tabIndex={isReachable ? 0 : -1}
      className={classes.join(' ')}
      title={edit && describeEdit(edit, row.values.get(column.name) ?? null)}
    >
      {editor ? (
        <CellInput editor={editor} onKeep={keep} onCancel={cancel} onEnlarge={enlarge} />
      ) : (
        <CellText row={row} column={column} edit={edit} />
      )}
    </td>
  );
}

function EditableRowContent({ store, row, columns, position, reachableColumn }: EditableRowProps): ReactNode {
  const { id, isNew } = row;
  const rowRef = useRef<HTMLTableRowElement>(null);
  const edits = useStore(store, (state) => state.edits.updates.get(id));
  const isDeleted = useStore(store, (state) => state.edits.deletions.has(id));
  const isSelected = useStore(store, (state) => state.selectedIds.has(id));
  const isJustAdded = useStore(store, (state) => state.addedRowId === id);
  const editor = useStore(store, (state) =>
    state.editor !== null && state.editor.row.id === id && !state.editor.isLarge ? state.editor : null,
  );
  const state = isNew ? 'new' : isDeleted ? 'deleted' : edits ? 'changed' : null;
  const mark = state === null ? null : MARKS[state];

  useEffect(() => {
    if (!isJustAdded) return;
    rowRef.current?.querySelector('td')?.focus();
    store.getState().forgetAddedRow();
  }, [isJustAdded, store]);

  return (
    <tr ref={rowRef} className={state === null ? undefined : `${state}-row`} aria-selected={isSelected}>
      <th scope="row">
        <label>
          <input
            type="checkbox"
            aria-label={isNew ? `Select new row ${position}` : `Select row ${position}`}
            checked={isSelected}
            disabled={!isNew && row.key === null}
            onChange={(event) => {
              store.getState().select(id, event.target.checked);
            }}
          />
          {mark && (
            <span role="img" aria-label={mark.label} title={mark.label}>
              <mark.icon size={ICON_SIZE} aria-hidden />
            </span>
          )}
        </label>
      </th>
      {columns.map((column) => (
        <EditableCell
          key={column.name}
          store={store}
          row={row}
          column={column}
          edit={edits?.cells.get(column.name)}
          editor={editor?.column.name === column.name ? editor : null}
          isReachable={reachableColumn === column.name}
        />
      ))}
    </tr>
  );
}

/** Drawn again only when something in this very row is different. */
export const EditableRow = memo(EditableRowContent);
