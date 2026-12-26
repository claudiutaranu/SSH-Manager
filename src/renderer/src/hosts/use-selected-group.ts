import { useState } from 'react';

const STORAGE_KEY = 'selected-group';

function readSaved(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    // Remembering the group is a convenience: without storage the first one opens.
    return null;
  }
}

function save(groupId: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, groupId);
  } catch {
    // Same as above: the choice still holds until the app closes.
  }
}

/** The group open in the sidebar, remembered between launches. An empty id stands for "No group". */
export function useSelectedGroup(): [groupId: string | null, select: (groupId: string) => void] {
  const [groupId, setGroupId] = useState(readSaved);
  const select = (id: string): void => {
    setGroupId(id);
    save(id);
  };
  return [groupId, select];
}
