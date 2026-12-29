import { createStore, type StoreApi } from 'zustand';

import { MAX_CHANGES_AT_ONCE, type EditableColumn, type RowChange } from '@shared/database-changes.js';
import type { DatabaseCell } from '@shared/database.js';
import { needsLargeEditor, whyNotEditable, type GridColumn, type GridRow } from './grid-rows.js';
import {
  addRow,
  changeCell,
  hasRoomFor,
  NO_EDITS,
  toggleDeletion,
  toRowChanges,
  type TableEdits,
} from './table-edits.js';

/** Undefined is a column of a new row that gets its default. */
export type Draft = DatabaseCell | undefined;
export type OpenEditor = {
  /** As it was on the screen when the editor was opened. A refresh does not change it. */
  row: GridRow;
  column: EditableColumn;
  value: Draft;
  /** What was typed already, when the text moves from the small field to the large one. */
  draft: Draft;
  isLarge: boolean;
};
export type OpenCell = { title: string; value: DatabaseCell; reason: string };
export type CellPlace = { rowId: string; column: string };

type EditingState = {
  edits: TableEdits;
  selectedIds: ReadonlySet<string>;
  focusedCell: CellPlace | null;
  addedRowId: string | null;
  editor: OpenEditor | null;
  viewer: OpenCell | null;
  /** Fixed when the review is opened, so exactly what was shown is saved. */
  review: readonly RowChange[] | null;
  /** The last thing worth telling. */
  message: string | null;

  focusCell: (place: CellPlace) => void;
  select: (rowId: string, isSelected: boolean) => void;
  /** Opens the editor, or shows the cell and says why it cannot be changed. */
  openCell: (row: GridRow, column: GridColumn) => void;
  closeViewer: () => void;
  /** Ignored when this editor is not the open one any more. */
  keep: (editor: OpenEditor, value: Draft) => void;
  cancel: (editor: OpenEditor) => void;
  enlarge: (editor: OpenEditor, draft: Draft) => void;
  addRow: () => void;
  forgetAddedRow: () => void;
  toggleDeletion: (rows: readonly GridRow[]) => void;
  openReview: () => void;
  closeReview: () => void;
  drop: (message: string | null) => void;
};
export type EditingStore = StoreApi<EditingState>;

const TOO_MANY = `At most ${MAX_CHANGES_AT_ONCE} changes can be saved at once. Save these first.`;

export function currentValue({ updates }: TableEdits, row: GridRow, column: string): Draft {
  const edit = updates.get(row.id)?.cells.get(column);
  return edit ? edit.after : row.values.get(column);
}

/** Everything that waits in one table. Rows listen only to their own part, so typing does not draw the others. */
export function createEditingStore(): EditingStore {
  return createStore<EditingState>()((set, get) => {
    const change = (next: TableEdits): void => {
      set(({ edits }) => ({ edits: next, message: next === edits ? TOO_MANY : null }));
    };
    const whyNot = (row: GridRow, column: GridColumn): string | null => {
      const { edits } = get();
      if (edits.deletions.has(row.id)) return 'This row is marked to be deleted.';
      return whyNotEditable(row, column) ?? (hasRoomFor(row, edits) ? null : TOO_MANY);
    };

    return {
      edits: NO_EDITS,
      selectedIds: new Set(),
      focusedCell: null,
      addedRowId: null,
      editor: null,
      viewer: null,
      review: null,
      message: null,

      focusCell: (focusedCell) => {
        set({ focusedCell });
      },
      select: (rowId, isSelected) => {
        set(({ selectedIds }) => {
          const next = new Set(selectedIds);
          if (isSelected) next.add(rowId);
          else next.delete(rowId);
          return { selectedIds: next };
        });
      },
      openCell: (row, column) => {
        const { edits, review } = get();
        if (review !== null) return;
        const { name, details } = column;
        const value = currentValue(edits, row, name);
        const reason = whyNot(row, column);
        if (reason !== null || details === null) {
          set({ viewer: { title: name, value: value ?? null, reason: reason ?? '' } });
          return;
        }
        const isLarge = needsLargeEditor(value, details);
        set({ editor: { row, column: details, value, draft: value, isLarge } });
      },
      closeViewer: () => {
        set({ viewer: null });
      },
      keep: (editor, value) => {
        if (get().editor !== editor) return;
        set({ editor: null });
        if (value === editor.value) return;
        change(changeCell(get().edits, { row: editor.row, column: editor.column.name, value }));
      },
      cancel: (editor) => {
        if (get().editor === editor) set({ editor: null });
      },
      enlarge: (editor, draft) => {
        if (get().editor === editor) set({ editor: { ...editor, draft, isLarge: true } });
      },
      addRow: () => {
        if (get().review !== null) return;
        change(addRow(get().edits));
        set(({ edits, message }) => ({ addedRowId: message === null ? (edits.additions.at(-1)?.id ?? null) : null }));
      },
      forgetAddedRow: () => {
        set({ addedRowId: null });
      },
      toggleDeletion: (rows) => {
        if (get().review === null && rows.length > 0) change(toggleDeletion(get().edits, rows));
      },
      openReview: () => {
        const changes = toRowChanges(get().edits);
        if (get().editor === null && changes.length > 0) set({ review: changes });
      },
      closeReview: () => {
        set({ review: null });
      },
      drop: (message) => {
        set({ edits: NO_EDITS, selectedIds: new Set(), addedRowId: null, editor: null, review: null, message });
      },
    };
  });
}
