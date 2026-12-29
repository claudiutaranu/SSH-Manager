import { Plus, Trash2, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { useStore } from 'zustand';

import type { EditingStore } from './editing-store.js';
import type { GridRow } from './grid-rows.js';
import { areAllDeleted } from './table-edits.js';

type RowActionsProps = { store: EditingStore; loadedRows: readonly GridRow[] };

const ICON_SIZE = 14;

export function RowActions({ store, loadedRows }: RowActionsProps): ReactNode {
  const edits = useStore(store, (state) => state.edits);
  const selectedIds = useStore(store, (state) => state.selectedIds);
  const { addRow, toggleDeletion } = store.getState();
  // Never those of another page, which nobody sees at this moment.
  const selected = [...edits.additions, ...loadedRows].filter(({ id }) => selectedIds.has(id));
  const isUndo = areAllDeleted(edits, selected);
  const Icon = isUndo ? Undo2 : Trash2;
  const action = isUndo ? 'Keep' : 'Delete';

  return (
    <>
      <button type="button" onClick={addRow}>
        <Plus size={ICON_SIZE} aria-hidden />
        Add row
      </button>
      <button
        type="button"
        disabled={selected.length === 0}
        title={selected.length === 0 ? 'Tick the rows first' : undefined}
        onClick={() => {
          toggleDeletion(selected);
        }}
      >
        <Icon size={ICON_SIZE} aria-hidden />
        {selected.length > 1 ? `${action} ${selected.length} rows` : `${action} row`}
      </button>
    </>
  );
}
