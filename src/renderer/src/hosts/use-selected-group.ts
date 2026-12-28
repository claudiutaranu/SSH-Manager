import { useState } from 'react';

import { readSaved, saveSetting } from '../helpers/saved-setting.js';

const STORAGE_KEY = 'selected-group';

/** The group open in the sidebar, remembered between launches. An empty id stands for "No group". */
export function useSelectedGroup(): [groupId: string | null, select: (groupId: string) => void] {
  const [groupId, setGroupId] = useState(() => readSaved(STORAGE_KEY));
  const select = (id: string): void => {
    setGroupId(id);
    saveSetting(STORAGE_KEY, id);
  };
  return [groupId, select];
}
