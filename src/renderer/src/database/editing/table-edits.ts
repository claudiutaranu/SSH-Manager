import { MAX_CHANGES_AT_ONCE, type RowChange, type RowValues } from '@shared/database-changes.js';
import type { DatabaseCell } from '@shared/database.js';
import type { Cells, GridRow } from './grid-rows.js';

/** `before` is what the user saw when this cell was changed for the first time. */
export type CellEdit = { before: DatabaseCell; after: DatabaseCell };
export type RowEdit = {
  key: Cells;
  /** The whole row as it was at the first change. */
  before: Cells;
  cells: ReadonlyMap<string, CellEdit>;
};
type Deletion = { key: Cells; before: Cells };

/** What waits to be saved, by the id of the row and never by its place on the screen. */
export type TableEdits = {
  updates: ReadonlyMap<string, RowEdit>;
  /** A row can be in both. Then it is deleted, and its other changes are there again when it is kept after all. */
  deletions: ReadonlyMap<string, Deletion>;
  additions: readonly GridRow[];
  additionCount: number;
};

export const NO_EDITS: TableEdits = { updates: new Map(), deletions: new Map(), additions: [], additionCount: 0 };

export function countChanges({ updates, deletions, additions }: TableEdits): number {
  return new Set([...updates.keys(), ...deletions.keys()]).size + additions.length;
}

function isTooMany(edits: TableEdits): boolean {
  return countChanges(edits) > MAX_CHANGES_AT_ONCE;
}

/** Whether there is room for a change in this row. */
export function hasRoomFor({ id, isNew }: GridRow, edits: TableEdits): boolean {
  return isNew || edits.updates.has(id) || countChanges(edits) < MAX_CHANGES_AT_ONCE;
}

function without<Value>(map: ReadonlyMap<string, Value>, key: string): Map<string, Value> {
  return new Map([...map].filter(([name]) => name !== key));
}

/** Undefined leaves the column of a new row to its default. */
export type CellChange = { row: GridRow; column: string; value: DatabaseCell | undefined };

export function changeCell(edits: TableEdits, { row, column, value }: CellChange): TableEdits {
  if (row.isNew) {
    const fill = ({ values }: GridRow): Cells =>
      value === undefined ? without(values, column) : new Map(values).set(column, value);
    const additions = edits.additions.map((item) => (item.id === row.id ? { ...item, values: fill(item) } : item));
    return { ...edits, additions };
  }
  const known = edits.updates.get(row.id);
  const seen = row.values.get(column);
  if (row.key === null || seen === undefined || value === undefined || !hasRoomFor(row, edits)) return edits;
  const edit = known?.cells.get(column);
  const before = edit ? edit.before : seen;
  const cells =
    value === before
      ? without(known?.cells ?? new Map<string, CellEdit>(), column)
      : new Map(known?.cells).set(column, { before, after: value });
  const updates =
    cells.size === 0
      ? without(edits.updates, row.id)
      : new Map(edits.updates).set(row.id, { key: known?.key ?? row.key, before: known?.before ?? row.values, cells });
  return { ...edits, updates };
}

/** The same edits when there is no room for one more. */
export function addRow(edits: TableEdits): TableEdits {
  const additionCount = edits.additionCount + 1;
  const row = { id: `new:${additionCount}`, key: null, values: new Map(), shortened: new Set<string>(), isNew: true };
  const next = { ...edits, additions: [...edits.additions, row], additionCount };
  return isTooMany(next) ? edits : next;
}

/** Everything on the screen, but what was changed counts as it was before that. */
function seenBefore(values: Cells, edit: RowEdit | undefined): Cells {
  const edited = [...(edit?.cells ?? [])].map(([name, { before }]) => [name, before] as const);
  return new Map([...values, ...edited]);
}

export function areAllDeleted({ deletions }: TableEdits, rows: readonly GridRow[]): boolean {
  return rows.length > 0 && rows.every(({ id }) => deletions.has(id));
}

/**
 * Marks these rows, or keeps them after all when every one of them is marked already. New rows just
 * go away. The same edits when there is no room for all of it.
 */
export function toggleDeletion(edits: TableEdits, rows: readonly GridRow[]): TableEdits {
  const deletions = new Map(edits.deletions);
  if (areAllDeleted(edits, rows)) {
    for (const { id } of rows) deletions.delete(id);
    return { ...edits, deletions };
  }
  for (const row of rows) {
    if (row.key === null || deletions.has(row.id)) continue;
    const edit = edits.updates.get(row.id);
    deletions.set(row.id, { key: edit?.key ?? row.key, before: seenBefore(row.values, edit) });
  }
  const removed = new Set(rows.map(({ id }) => id));
  const next = { ...edits, deletions, additions: edits.additions.filter(({ id }) => !removed.has(id)) };
  return isTooMany(next) ? edits : next;
}

function toValues(cells: Cells): RowValues {
  return Object.fromEntries(cells);
}

function toNewValues(cells: RowEdit['cells']): RowValues {
  return Object.fromEntries([...cells].map(([name, { after }]) => [name, after]));
}

/** Rows are deleted first, so a new one can take over a value that has to be unique. */
export function toRowChanges({ updates, deletions, additions }: TableEdits): RowChange[] {
  return [
    ...[...deletions.values()].map(({ key, before }): RowChange => ({
      type: 'delete',
      key: toValues(key),
      before: toValues(before),
    })),
    ...[...updates]
      .filter(([id]) => !deletions.has(id))
      .map(([, edit]): RowChange => ({
        type: 'update',
        key: toValues(edit.key),
        before: toValues(seenBefore(edit.before, edit)),
        after: toNewValues(edit.cells),
      })),
    ...additions.map(({ values }): RowChange => ({ type: 'insert', values: toValues(values) })),
  ];
}
