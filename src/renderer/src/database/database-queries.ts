import { keepPreviousData, queryOptions, type QueryClient } from '@tanstack/react-query';

import type { DatabaseRef, DocumentQuery, RowSort, TableName } from '@shared/database.js';
import { request } from '../api/api-client.js';

/**
 * Results belong to the tab, which stays the same when it reconnects, so nothing on the screen is
 * lost. The connection changes every time, and is used only for asking again.
 */
export type DatabaseSource = DatabaseRef & { tabId: string };

/** Everything read from one database, in every tab that shows it. */
export function databaseKey(loginId: string): readonly string[] {
  return ['database', loginId];
}

const LOGINS_KEY = ['database-logins'];

export function loginsQuery({ tabId, sessionId }: Omit<DatabaseSource, 'loginId'>) {
  return queryOptions({
    // Another connection asks again, and until then the old answer stays on the screen.
    queryKey: [...LOGINS_KEY, tabId, sessionId],
    queryFn: () => request('database:logins', { sessionId }),
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  });
}

/** Another tab can show the same host. */
export async function refreshLogins(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: LOGINS_KEY });
}

export function overviewQuery({ tabId, ...ref }: DatabaseSource) {
  return queryOptions({
    queryKey: [...databaseKey(ref.loginId), tabId, 'overview'],
    queryFn: () => request('database:overview', ref),
    staleTime: Infinity,
  });
}

export function tablesQuery({ tabId, ...ref }: DatabaseSource, database: string) {
  return queryOptions({
    queryKey: [...databaseKey(ref.loginId), tabId, 'tables', database],
    queryFn: () => request('database:tables', { ...ref, database }),
    staleTime: Infinity,
  });
}

export function rowsQuery({ tabId, ...ref }: DatabaseSource, view: TableName & { page: number; sort: RowSort | null }) {
  return queryOptions({
    queryKey: [...databaseKey(ref.loginId), tabId, 'rows', view],
    queryFn: () => request('database:rows', { ...ref, ...view }),
    staleTime: Infinity,
  });
}

export function documentsQuery(
  { tabId, ...ref }: DatabaseSource,
  view: TableName & { query: DocumentQuery; page: number },
) {
  return queryOptions({
    queryKey: [...databaseKey(ref.loginId), tabId, 'documents', view],
    queryFn: () => request('database:documents', { ...ref, ...view }),
    staleTime: Infinity,
    // A mistake in a filter is told at once.
    retry: false,
  });
}

export function schemaQuery({ tabId, ...ref }: DatabaseSource, database: string) {
  return queryOptions({
    queryKey: [...databaseKey(ref.loginId), tabId, 'schema', database],
    queryFn: () => request('database:schema', { ...ref, database }),
    staleTime: Infinity,
  });
}

export function structureQuery({ tabId, ...ref }: DatabaseSource, name: TableName) {
  return queryOptions({
    queryKey: [...databaseKey(ref.loginId), tabId, 'structure', name],
    queryFn: () => request('database:structure', { ...ref, ...name }),
    staleTime: Infinity,
  });
}

export function editableTableQuery({ tabId, ...ref }: DatabaseSource, name: TableName) {
  return queryOptions({
    queryKey: [...databaseKey(ref.loginId), tabId, 'editable-table', name],
    queryFn: () => request('database:editable-table', { ...ref, ...name }),
    staleTime: Infinity,
  });
}

/**
 * Asks again for the rows on the screen of this tab, and later for every other page that was read
 * before. Another tab may have lost its connection, and asking there now would replace its rows with an error.
 */
export async function refreshRows(
  queryClient: QueryClient,
  { loginId, tabId }: Pick<DatabaseSource, 'loginId' | 'tabId'>,
): Promise<void> {
  await queryClient.invalidateQueries({
    queryKey: databaseKey(loginId),
    predicate: ({ queryKey }) => queryKey[3] === 'rows',
    refetchType: 'none',
  });
  await queryClient.refetchQueries({ queryKey: [...databaseKey(loginId), tabId, 'rows'], type: 'active' });
}
