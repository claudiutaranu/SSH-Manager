import type { RowSort } from '@shared/database.js';

const PLAIN_NAME = /^[A-Za-z_$][\w$]*$/;
const SIMPLE_SORT = /^\{ (.+): (-?1) \}$/;

function writeSort({ column, isDescending }: RowSort): string {
  const name = PLAIN_NAME.test(column) ? column : JSON.stringify(column);
  return `{ ${name}: ${isDescending ? -1 : 1} }`;
}

/** The column that a sort was written for by a click. Null for one that says more. */
export function findSortedColumn(text: string, columns: readonly string[]): RowSort | null {
  if (!SIMPLE_SORT.test(text)) return null;
  const options = columns.flatMap((column) => [
    { column, isDescending: false },
    { column, isDescending: true },
  ]);
  return options.find((option) => writeSort(option) === text) ?? null;
}

/** Ascending, then descending, then none. */
export function writeNextSort(current: RowSort | null, column: string): string {
  if (current?.column !== column) return writeSort({ column, isDescending: false });
  return current.isDescending ? '' : writeSort({ column, isDescending: true });
}
