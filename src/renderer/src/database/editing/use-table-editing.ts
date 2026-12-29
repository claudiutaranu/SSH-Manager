import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useStore } from 'zustand';

import type { EditableTable } from '@shared/database-changes.js';
import type { DatabaseResult, TableName } from '@shared/database.js';
import { editableTableQuery, type DatabaseSource } from '../database-queries.js';
import { useMarkUnsaved } from '../unsaved-changes.js';
import { createEditingStore, type EditingStore } from './editing-store.js';
import { toGrid, type Grid } from './grid-rows.js';
import { countChanges } from './table-edits.js';

type TableEditingOptions = {
  source: DatabaseSource;
  name: TableName;
  isEnabled: boolean;
  result: DatabaseResult | undefined;
};
export type TableEditing = {
  store: EditingStore;
  table: UseQueryResult<EditableTable>;
  /** Null while the rows cannot be changed, whatever the reason. */
  grid: Grid | null;
};

/** The changes live here and not in the grid, so they outlast other pages, other views and errors. */
export function useTableEditing({ source, name, isEnabled, result }: TableEditingOptions): TableEditing {
  const [store] = useState(createEditingStore);
  const table = useQuery({ ...editableTableQuery(source, name), enabled: isEnabled });
  const columns = isEnabled && table.data?.obstacle === null ? table.data.columns : null;
  const grid = useMemo(() => (columns && result ? toGrid(result, columns) : null), [columns, result]);
  const hasUnsaved = useStore(store, ({ edits, editor }) => countChanges(edits) > 0 || editor !== null);
  useMarkUnsaved(hasUnsaved);
  return { store, table, grid };
}
