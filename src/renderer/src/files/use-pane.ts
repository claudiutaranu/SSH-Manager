import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

import { arrangeFiles, type FileFilter, type SortColumn } from '@shared/file-list.js';
import type { DirectoryListing, FileEntry } from '@shared/ipc-contract.js';

type PaneOptions = {
  id: string;
  isVisible: boolean;
  showsHidden: boolean;
  /** Null asks for the starting folder. */
  load: (path: string | null) => Promise<DirectoryListing>;
};

export type Pane = {
  /** Null until the first listing arrives. */
  path: string | null;
  entries: FileEntry[];
  selected: FileEntry[];
  filter: FileFilter;
  error: Error | null;
  isLoading: boolean;
  open: (path: string) => void;
  refresh: () => Promise<unknown>;
  select: (name: string, isAdding: boolean) => void;
  sortBy: (column: SortColumn) => void;
  changeFilter: (change: Partial<FileFilter>) => void;
};

/** One side of the file view: the open folder, how it is shown, and what is selected in it. */
export function usePane({ id, isVisible, showsHidden, load }: PaneOptions): Pane {
  const [requestedPath, setRequestedPath] = useState<string | null>(null);
  const [names, setNames] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState<FileFilter>({
    text: '',
    showsHidden,
    sort: { column: 'name', isDescending: false },
  });
  const listing = useQuery({
    queryKey: ['files', id, requestedPath],
    queryFn: () => load(requestedPath),
    enabled: isVisible,
  });
  const found = listing.data?.entries;
  // Sorting thousands of names on every click would be felt.
  const entries = useMemo(() => arrangeFiles(found ?? [], filter), [found, filter]);
  const changeFilter = (change: Partial<FileFilter>): void => {
    setFilter((current) => ({ ...current, ...change }));
  };

  return {
    path: listing.data?.path ?? requestedPath,
    entries,
    // Only what is still visible counts, so nothing hidden by the filter is copied by surprise.
    selected: entries.filter(({ name }) => names.has(name)),
    filter,
    error: listing.error,
    isLoading: listing.isPending,
    open: (path) => {
      setRequestedPath(path);
      setNames(new Set());
      changeFilter({ text: '' });
    },
    refresh: () => listing.refetch(),
    select: (name, isAdding) => {
      setNames((current) => {
        if (!isAdding) return new Set([name]);
        return current.has(name)
          ? new Set([...current].filter((other) => other !== name))
          : new Set([...current, name]);
      });
    },
    sortBy: (column) => {
      const { sort } = filter;
      changeFilter({ sort: { column, isDescending: sort.column === column && !sort.isDescending } });
    },
    changeFilter,
  };
}
