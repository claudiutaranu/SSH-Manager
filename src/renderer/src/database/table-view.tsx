import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, RefreshCw, SquareTerminal } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { ROWS_PER_PAGE, type RowSort, type TableName } from '@shared/database.js';
import { request } from '../api/api-client.js';
import { ErrorMessage } from '../ui/error-message.js';
import { IconButton } from '../ui/icon-button.js';
import { rowsQuery, type DatabaseSource } from './database-queries.js';
import { ExportButton } from './export-button.js';
import { ChangesBar } from './editing/changes-bar.js';
import { EditNotice } from './editing/edit-notice.js';
import { EditableGrid } from './editing/editable-grid.js';
import { EditingDialogs } from './editing/editing-dialogs.js';
import { RowActions } from './editing/row-actions.js';
import { useTableEditing } from './editing/use-table-editing.js';
import { RelationsView } from './relations/relations-view.js';
import type { TableViewName } from './use-database-tabs.js';
import { ResultGrid } from './result-grid.js';
import { TableStructureView } from './table-structure-view.js';
import { ViewSwitch } from './view-switch.js';

const NO_LINKS = { dependents: [], followers: [] };

export type TableViewProps = {
  source: DatabaseSource;
  name: TableName;
  /** Whether this login may change anything. */
  canChange: boolean;
  view: TableViewName;
  onChangeView: (view: TableViewName) => void;
  /** Shows another table of the same database, with its relations. */
  onOpenRelated: (table: string) => void;
  onOpenQuery: () => void;
};

const ICON_SIZE = 14;

export function TableView(props: TableViewProps): ReactNode {
  const { source, name, canChange, view, onChangeView, onOpenRelated, onOpenQuery } = props;
  const { sessionId, loginId } = source;
  const showsData = view === 'data';
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<RowSort | null>(null);
  const rows = useQuery({
    ...rowsQuery(source, { ...name, page, sort }),
    placeholderData: keepPreviousData,
    enabled: showsData,
  });
  const { store, table, grid } = useTableEditing({
    source,
    name,
    isEnabled: canChange && showsData,
    result: rows.data,
  });
  const firstRow = page * ROWS_PER_PAGE + 1;
  const rowCount = rows.data?.rows.length ?? 0;

  const refresh = (): void => {
    void rows.refetch();
    if (canChange) void table.refetch();
  };

  /** Ascending, then descending, then the order of the table itself. */
  const sortBy = (column: string): void => {
    setPage(0);
    setSort((current) => {
      if (current?.column !== column) return { column, isDescending: false };
      return current.isDescending ? null : { column, isDescending: true };
    });
  };

  return (
    <>
      <div className="database-bar">
        <ViewSwitch view={view} dataLabel="Data" onChange={onChangeView} />
        <button type="button" onClick={onOpenQuery}>
          <SquareTerminal size={ICON_SIZE} aria-hidden />
          Write a query
        </button>
        <ExportButton onExport={() => request('database:export-table', { sessionId, loginId, ...name })} />
        {grid && !rows.error && <RowActions store={store} loadedRows={grid.rows} />}
      </div>
      {view === 'structure' && <TableStructureView source={source} name={name} />}
      {view === 'relations' && <RelationsView source={source} {...name} onOpenTable={onOpenRelated} />}
      {showsData && (
        <ErrorMessage error={rows.error} className="database-message">
          {sort && (
            <button
              type="button"
              onClick={() => {
                setSort(null);
              }}
            >
              Show without sorting
            </button>
          )}
        </ErrorMessage>
      )}
      {showsData && !rows.error && rows.isPending && <p className="database-message">Loading…</p>}
      {showsData && !rows.error && grid && (
        <EditableGrid
          label={name.table}
          store={store}
          grid={grid}
          sort={sort}
          onSort={sortBy}
          isOutdated={rows.isPlaceholderData || rows.isRefetching}
        />
      )}
      {showsData && !rows.error && rows.data && !grid && (
        <ResultGrid
          label={name.table}
          result={rows.data}
          sort={sort}
          onSort={sortBy}
          isOutdated={rows.isPlaceholderData}
        />
      )}
      {canChange && (
        <>
          <ChangesBar store={store} />
          <EditingDialogs store={store} source={source} name={name} links={table.data ?? NO_LINKS} />
        </>
      )}
      {showsData && (
        <footer>
          <span>
            {rows.isPlaceholderData
              ? 'Loading…'
              : rowCount === 0
                ? 'No rows'
                : `Rows ${firstRow}–${firstRow + rowCount - 1}`}
          </span>
          <IconButton
            icon={ChevronLeft}
            label="Previous page"
            disabled={page === 0}
            onClick={() => {
              setPage(page - 1);
            }}
          />
          <IconButton
            icon={ChevronRight}
            label="Next page"
            disabled={rows.data?.isCut !== true || rows.isPlaceholderData}
            onClick={() => {
              setPage(page + 1);
            }}
          />
          <IconButton icon={RefreshCw} label="Refresh" onClick={refresh} />
          {canChange ? (
            <EditNotice table={table} />
          ) : (
            <span className="hint">Double-click a cell to see all of it</span>
          )}
        </footer>
      )}
    </>
  );
}
