import type { Query, QueryClient } from '@tanstack/react-query';

import { databaseKey } from '../database-queries.js';
import { useUnsavedStore, type UnsavedPlace } from '../unsaved-changes.js';

/** The rows of a table are kept under the login, the tab, this word and the table. */
const ROWS = 'rows';

function isRows({ queryKey }: Query): boolean {
  return queryKey[3] === ROWS;
}

function hasUnsavedEdits({ queryKey }: Query, places: readonly UnsavedPlace[]): boolean {
  const [, loginId, tabId, , view] = queryKey;
  if (typeof view !== 'object' || view === null || !('database' in view) || !('table' in view)) return false;
  const databaseTabId = JSON.stringify([view.database, view.table]);
  return places.some(
    (place) => place.loginId === loginId && place.tabId === tabId && place.databaseTabId === databaseTabId,
  );
}

/**
 * After a change every open table may show old rows. One with edits that are not saved is only marked
 * as old: a failed refresh would take the table off the screen, and the edits with it.
 */
export async function refreshRows(queryClient: QueryClient, loginId: string): Promise<void> {
  const queryKey = databaseKey(loginId);
  await queryClient.invalidateQueries({ queryKey, predicate: isRows, refetchType: 'none' });
  const { places } = useUnsavedStore.getState();
  await queryClient.refetchQueries({
    queryKey,
    type: 'active',
    predicate: (query) => isRows(query) && !hasUnsavedEdits(query, places),
  });
}
