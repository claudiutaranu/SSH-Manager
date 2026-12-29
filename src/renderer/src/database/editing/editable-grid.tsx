import type { KeyboardEvent, ReactNode } from 'react';
import { useStore } from 'zustand';

import type { RowSort } from '@shared/database.js';
import { GridHeadings } from '../grid-headings.js';
import { EditableRow } from './editable-row.js';
import type { EditingStore } from './editing-store.js';
import { whyNotEditable, type Grid, type GridColumn, type GridRow } from './grid-rows.js';
import { hasRoomFor } from './table-edits.js';

type EditableGridProps = {
  label: string;
  store: EditingStore;
  grid: Grid;
  sort: RowSort | null;
  onSort: (column: string) => void;
  /** Others are on their way. */
  isOutdated: boolean;
};
type Place = { cell: HTMLTableCellElement; row: GridRow; column: GridColumn };

/** Before the first column stands the one that selects a row. */
const FIRST_CELL = 1;
/** Rows and columns to go. */
const ARROWS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

export function EditableGrid({ label, store, grid, sort, onSort, isOutdated }: EditableGridProps): ReactNode {
  const additions = useStore(store, (state) => state.edits.additions);
  const focused = useStore(store, (state) => state.focusedCell);
  const { focusCell, openCell, cancel } = store.getState();
  const { columns } = grid;
  const rows = [...additions, ...grid.rows];
  const isFocusedHere =
    rows.some(({ id }) => id === focused?.rowId) && columns.some(({ name }) => name === focused?.column);
  const reachable = isFocusedHere ? focused : { rowId: rows[0]?.id, column: columns[0]?.name };

  const placeOf = (cell: Element | null | undefined): Place | null => {
    const line = cell?.parentElement;
    if (!(cell instanceof HTMLTableCellElement) || !(line instanceof HTMLTableRowElement)) return null;
    const row = rows[line.sectionRowIndex];
    const column = columns[cell.cellIndex - FIRST_CELL];
    return row && column ? { cell, row, column } : null;
  };
  const placeAround = (target: EventTarget): Place | null =>
    placeOf(target instanceof Element ? target.closest('td') : null);

  const canOpen = ({ row, column }: Place): boolean => {
    const { edits } = store.getState();
    return whyNotEditable(row, column) === null && !edits.deletions.has(row.id) && hasRoomFor(row, edits);
  };

  /** Enters the next cell that can be changed. A long text only gets the focus, so no window opens by itself. */
  const goOn = (from: HTMLTableCellElement, isBackwards: boolean): void => {
    const cells = [...(from.closest('tbody')?.querySelectorAll('td') ?? [])];
    const start = cells.indexOf(from);
    const ahead = isBackwards ? cells.slice(0, start).reverse() : cells.slice(start + 1);
    for (const cell of ahead) {
      const place = placeOf(cell);
      if (!place || !canOpen(place)) continue;
      cell.focus();
      openCell(place.row, place.column);
      const opened = store.getState().editor;
      if (opened?.isLarge === true) cancel(opened);
      return;
    }
  };

  const handleKey = (event: KeyboardEvent): void => {
    const place = placeAround(event.target);
    if (!place) return;
    const { cell, row, column } = place;
    if (event.key === 'Tab' && event.target instanceof HTMLInputElement) {
      event.preventDefault();
      goOn(cell, event.shiftKey);
      return;
    }
    if (event.target !== cell) return;
    if (event.key === 'Enter' || event.key === 'F2') {
      event.preventDefault();
      openCell(row, column);
      return;
    }
    const [down, right] = ARROWS[event.key] ?? [0, 0];
    if (down === 0 && right === 0) return;
    event.preventDefault();
    const line = cell.closest('tbody')?.rows[rows.indexOf(row) + down];
    const next = placeOf(line?.cells[cell.cellIndex + right]);
    next?.cell.focus();
  };

  return (
    <div className={isOutdated ? 'result-grid editable outdated' : 'result-grid editable'} aria-busy={isOutdated}>
      <table
        role="grid"
        aria-label={label}
        aria-multiselectable
        onKeyDown={handleKey}
        onDoubleClick={(event) => {
          const place = placeAround(event.target);
          // In an open field a double click selects a word.
          if (place && !(event.target instanceof Element && event.target.closest('.cell-input'))) {
            openCell(place.row, place.column);
          }
        }}
        onFocus={(event) => {
          const place = placeAround(event.target);
          if (place) focusCell({ rowId: place.row.id, column: place.column.name });
        }}
      >
        <GridHeadings columns={columns} sort={sort} onSort={onSort}>
          <th className="row-mark" aria-label="Selected" />
        </GridHeadings>
        <tbody>
          {rows.map((row, index) => (
            <EditableRow
              key={row.id}
              store={store}
              row={row}
              columns={columns}
              position={row.isNew ? index + 1 : index + 1 - additions.length}
              reachableColumn={reachable?.rowId === row.id ? (reachable.column ?? null) : null}
            />
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="empty">No rows.</p>}
    </div>
  );
}
