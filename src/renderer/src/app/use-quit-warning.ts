import { useEffect } from 'react';

import { useUnsavedStore } from '../database/unsaved-changes.js';
import { useEditorStore } from '../editor/editor-store.js';
import { useSessionStore } from '../sessions/session-store.js';

/** Makes the app ask before it quits. The question itself comes from the main process. */
export function useQuitWarning(): void {
  const hasUnsaved = useEditorStore(({ files }) => files.some(({ hasChanges }) => hasChanges));
  const isCopying = useSessionStore(({ sessions }) => sessions.some((session) => session.isCopying));
  const hasChanges = useUnsavedStore(({ places }) => places.length > 0);
  const wouldLose = hasUnsaved || isCopying || hasChanges;
  useEffect(() => {
    if (!wouldLose) return undefined;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [wouldLose]);
}
