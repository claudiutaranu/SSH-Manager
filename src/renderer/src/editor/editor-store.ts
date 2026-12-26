import { create } from 'zustand';

export type OpenFile = { tabId: string; path: string; hasChanges: boolean };

type EditorState = {
  files: OpenFile[];
  /** The file shown in each connection tab. */
  activePaths: Readonly<Record<string, string>>;
  open: (tabId: string, path: string) => void;
  markChanged: (tabId: string, path: string, hasChanges: boolean) => void;
  close: (tabId: string, path: string) => void;
  closeAll: (tabId: string) => void;
};

/** Which files are open, and which have unsaved changes. The text itself stays in the editors. */
export const useEditorStore = create<EditorState>()((set) => ({
  files: [],
  activePaths: {},
  open: (tabId, path) => {
    set(({ files, activePaths }) => {
      const isOpen = files.some((file) => file.tabId === tabId && file.path === path);
      return {
        files: isOpen ? files : [...files, { tabId, path, hasChanges: false }],
        activePaths: { ...activePaths, [tabId]: path },
      };
    });
  },
  markChanged: (tabId, path, hasChanges) => {
    set(({ files }) => ({
      files: files.map((file) => (file.tabId === tabId && file.path === path ? { ...file, hasChanges } : file)),
    }));
  },
  close: (tabId, path) => {
    set(({ files, activePaths }) => {
      const remaining = files.filter((file) => file.tabId !== tabId || file.path !== path);
      const next = remaining.findLast((file) => file.tabId === tabId)?.path ?? '';
      return {
        files: remaining,
        activePaths: activePaths[tabId] === path ? { ...activePaths, [tabId]: next } : activePaths,
      };
    });
  },
  closeAll: (tabId) => {
    set(({ files }) => ({ files: files.filter((file) => file.tabId !== tabId) }));
  },
}));
