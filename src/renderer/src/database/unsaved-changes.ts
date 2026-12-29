import { createContext, useContext, useEffect } from 'react';
import { create } from 'zustand';

/** The tab of the connection, and in it the one of the table or query. */
export type UnsavedPlace = { tabId: string; loginId: string; databaseTabId: string };

type UnsavedState = { places: readonly UnsavedPlace[]; mark: (place: UnsavedPlace) => () => void };

/** Changes that only this page knows, or that the server undoes unless they are kept. */
export const useUnsavedStore = create<UnsavedState>()((set) => ({
  places: [],
  mark: (place) => {
    set(({ places }) => ({ places: [...places, place] }));
    return () => {
      set(({ places }) => ({ places: places.filter((item) => item !== place) }));
    };
  },
}));

export const UnsavedPlaceContext = createContext<UnsavedPlace | null>(null);

/** While true, the app asks before this table or query, its connection or the whole app is closed. */
export function useMarkUnsaved(isUnsaved: boolean): void {
  const place = useContext(UnsavedPlaceContext);
  const mark = useUnsavedStore((state) => state.mark);
  const { tabId, loginId, databaseTabId } = place ?? {};
  useEffect(() => {
    if (!isUnsaved || tabId === undefined || loginId === undefined || databaseTabId === undefined) return undefined;
    return mark({ tabId, loginId, databaseTabId });
  }, [isUnsaved, tabId, loginId, databaseTabId, mark]);
}
