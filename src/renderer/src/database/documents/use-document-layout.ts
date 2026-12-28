import { create } from 'zustand';

import { readSaved, saveSetting } from '../../helpers/saved-setting.js';

const STORAGE_KEY = 'document-layout';

type DocumentLayout = 'json' | 'table';
type LayoutSetting = { layout: DocumentLayout; setLayout: (layout: DocumentLayout) => void };

/** Shared by all collections, and kept for the next time. */
export const useDocumentLayout = create<LayoutSetting>()((set) => ({
  layout: readSaved(STORAGE_KEY) === 'table' ? 'table' : 'json',
  setLayout: (layout) => {
    set({ layout });
    saveSetting(STORAGE_KEY, layout);
  },
}));
