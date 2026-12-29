import { useState, type ReactNode } from 'react';

import type { DatabaseCell, DatabaseResult, RowSort } from '@shared/database.js';
import { CellViewer } from './cell-viewer.js';
import { GridHeadings } from './grid-headings.js';

type ResultGridProps = {
  label: string;
  result: DatabaseResult;
  sort?: RowSort | null;
  /** Without it the headings are plain text. */
  onSort?: (column: string) => void;
  /** These are the rows from before, while others are on their way. */
  isOutdated?: boolean;
};
type OpenCell = { column: string; value: string };

function Cell({ value }: { value: DatabaseCell }): ReactNode {
  if (value === null) return <em>NULL</em>;
  return value;
}

export function ResultGrid({ label, result, sort = null, onSort, isOutdated = false }: ResultGridProps): ReactNode {
  const [opened, setOpened] = useState<OpenCell | null>(null);
  const { columns, rows } = result;

  return (
    <div className={isOutdated ? 'result-grid outdated' : 'result-grid'} aria-busy={isOutdated}>
      <table aria-label={label}>
        <GridHeadings columns={columns} sort={sort} onSort={onSort} />
        <tbody>
          {rows.map((row, rowIndex) => (
            // Rows have no name of their own, and a new result replaces all of them at once.
            <tr key={rowIndex}>
              {row.map((value, index) => {
                const column = columns[index];
                return (
                  <td
                    key={`${String(index)}-${column?.name ?? ''}`}
                    className={column?.isNumber === true ? 'number' : undefined}
                    onDoubleClick={() => {
                      if (value !== null) setOpened({ column: column?.name ?? '', value });
                    }}
                  >
                    <Cell value={value} />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="empty">No rows.</p>}
      {opened && (
        <CellViewer
          title={opened.column}
          value={opened.value}
          onClose={() => {
            setOpened(null);
          }}
        />
      )}
    </div>
  );
}
