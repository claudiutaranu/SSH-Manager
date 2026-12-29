import { ArrowDown, ArrowUp } from 'lucide-react';
import type { ReactNode } from 'react';

import type { DatabaseColumn, RowSort } from '@shared/database.js';

type GridHeadingsProps = {
  columns: readonly DatabaseColumn[];
  sort: RowSort | null;
  /** Without it the headings are plain text. */
  onSort: ((column: string) => void) | undefined;
  /** Another heading, before all of these. */
  children?: ReactNode;
};

const ICON_SIZE = 13;

export function GridHeadings({ columns, sort, onSort, children }: GridHeadingsProps): ReactNode {
  return (
    <thead>
      <tr>
        {children}
        {columns.map(({ name, isNumber }, index) => {
          const direction = sort?.column === name ? (sort.isDescending ? 'descending' : 'ascending') : 'none';
          return (
            // Two columns of one query can have the same name, and their order never changes.
            <th key={`${String(index)}-${name}`} className={isNumber ? 'number' : undefined} aria-sort={direction}>
              {onSort ? (
                <button
                  type="button"
                  onClick={() => {
                    onSort(name);
                  }}
                >
                  {name}
                  {direction === 'ascending' && <ArrowUp size={ICON_SIZE} aria-hidden />}
                  {direction === 'descending' && <ArrowDown size={ICON_SIZE} aria-hidden />}
                </button>
              ) : (
                name
              )}
            </th>
          );
        })}
      </tr>
    </thead>
  );
}
