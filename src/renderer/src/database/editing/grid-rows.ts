import type { EditableColumn } from '@shared/database-changes.js';
import type { DatabaseCell, DatabaseResult } from '@shared/database.js';
import { hasMixedLineEndings } from '@shared/line-endings.js';

/** By name of the column. A map, because a column can have any name, also one that every object has. */
export type Cells = ReadonlyMap<string, DatabaseCell>;
export type GridColumn = {
  name: string;
  isNumber: boolean;
  /** Null for a column that nothing is known about. */
  details: EditableColumn | null;
};
export type GridRow = {
  /** Made from the primary key, so it is the same row on every page, in every order and after a refresh. */
  id: string;
  /** Null when nothing says for sure which row it is, and for a new one. */
  key: Cells | null;
  /** As they were loaded. A column that is missing in a new row gets its default. */
  values: Cells;
  /** Columns of which only the start is here. */
  shortened: ReadonlySet<string>;
  isNew: boolean;
};
export type Grid = { columns: readonly GridColumn[]; rows: readonly GridRow[] };

const LARGE_TEXT_LENGTH = 120;
/** How the main process writes bytes that are too many to show. */
const START_OF_BYTES = /… \(\d+ bytes\)$/;

function toColumns(result: DatabaseResult, details: readonly EditableColumn[]): GridColumn[] {
  const known = new Map(details.map((column) => [column.name, column]));
  // An empty table may arrive without any, and still needs them for a new row.
  const columns = result.columns.length > 0 ? result.columns : details.map(({ name }) => ({ name, isNumber: false }));
  return columns.map((column) => ({ ...column, details: known.get(column.name) ?? null }));
}

function isStartOnly({ details }: GridColumn, value: DatabaseCell): boolean {
  return details?.isEditable === false && value !== null && START_OF_BYTES.test(value);
}

type KnownKey = { names: readonly string[]; values: Cells; shortened: ReadonlySet<string> };

function readKey({ names, values, shortened }: KnownKey): Cells | null {
  const key = new Map<string, DatabaseCell>();
  for (const name of names) {
    const value = values.get(name);
    // The server can hide a column from "SELECT *", also one of the primary key.
    if (value === undefined || value === null || shortened.has(name)) return null;
    key.set(name, value);
  }
  return key.size === 0 ? null : key;
}

export function toGrid(result: DatabaseResult, details: readonly EditableColumn[]): Grid {
  const columns = toColumns(result, details);
  const names = details.filter(({ isPrimary }) => isPrimary).map(({ name }) => name);
  const shortenedOf = new Map<number, Set<string>>();
  for (const [row, column] of result.shortenedCells) {
    const name = columns[column]?.name;
    if (name !== undefined) shortenedOf.set(row, (shortenedOf.get(row) ?? new Set()).add(name));
  }
  const rows = result.rows.map((cells, index) => {
    const values = new Map(columns.map(({ name }, column) => [name, cells[column] ?? null]));
    const shortened = shortenedOf.get(index) ?? new Set<string>();
    for (const column of columns) {
      if (isStartOnly(column, values.get(column.name) ?? null)) shortened.add(column.name);
    }
    const key = readKey({ names, values, shortened });
    const id = key ? `key:${JSON.stringify([...key.values()])}` : `position:${index}`;
    return { id, key, values, shortened, isNew: false };
  });
  return { columns, rows: withoutDoubles(rows) };
}

/** Two rows with one key would mean that the key is not what it seems, so neither of them is changed. */
function withoutDoubles(rows: readonly GridRow[]): GridRow[] {
  const seen = new Set<string>();
  const doubles = new Set<string>();
  for (const { id } of rows) (seen.has(id) ? doubles : seen).add(id);
  return rows.map((row, index) => (doubles.has(row.id) ? { ...row, id: `position:${index}`, key: null } : row));
}

/** Null when it can be changed. */
export function whyNotEditable(row: GridRow, { name, details }: GridColumn): string | null {
  if (!row.isNew && row.key === null) {
    return 'Nothing here says for sure which row this is, so it cannot be changed.';
  }
  if (details === null) return 'Nothing is known about this column, so it cannot be changed here.';
  if (!details.isEditable) {
    return 'This column holds bytes, or the server works it out itself, so it cannot be changed here.';
  }
  if (row.shortened.has(name)) return 'This is only the start of a very long value, so it cannot be changed here.';
  if (hasMixedLineEndings(row.values.get(name) ?? '')) {
    return 'This text mixes different line endings. Changing it here would change all of them.';
  }
  return null;
}

/** A field of one line removes line breaks without a word, and shows too little of a long text. */
export function needsLargeEditor(value: DatabaseCell | undefined, { type }: EditableColumn): boolean {
  if (/json/i.test(type)) return true;
  if (value === null || value === undefined) return false;
  return value.length > LARGE_TEXT_LENGTH || /[\r\n]/.test(value) || /^\s*[[{]/.test(value);
}
