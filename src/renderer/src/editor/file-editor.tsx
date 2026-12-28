import { useMutation, useQuery } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

import { languageOf } from '@shared/file-language.js';
import type { RemoteTextFile } from '@shared/ipc-contract.js';
import { hasMixedLineEndings } from '@shared/line-endings.js';
import { request, RequestError } from '../api/api-client.js';
import { describeError } from '../helpers/error-messages.js';
import { hasCommandKey, isMac } from '../helpers/platform.js';
import { useEditorStore } from './editor-store.js';
import { monaco, THEME } from './monaco.js';
import { FailedToLoad } from '../ui/failed-to-load.js';
import { CODE_FONT } from '../helpers/fonts.js';

type FileEditorProps = {
  tabId: string;
  /** Changes when the tab reconnects. The text and its history stay. */
  connectionId: string;
  path: string;
  isActive: boolean;
};
type LoadedEditorProps = FileEditorProps & { file: RemoteTextFile; reloadError: Error | null; onReload: () => void };
/** What is on the server, as far as this editor knows. */
type SavedState = { version: string; modelVersion: number };

const ICON_SIZE = 15;
const FONT_SIZE = 13;

function isSaveShortcut(event: React.KeyboardEvent): boolean {
  return hasCommandKey(event) && !event.shiftKey && event.key.toLowerCase() === 's';
}

function LoadedEditor({
  tabId,
  connectionId,
  path,
  isActive,
  file,
  reloadError,
  onReload,
}: LoadedEditorProps): ReactNode {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const savedRef = useRef<SavedState>({ version: file.version, modelVersion: 0 });
  /** The server may hold half of an earlier save. That is no change by someone else. */
  const wasInterruptedRef = useRef(false);
  const markChanged = useEditorStore((state) => state.markChanged);
  const hasChanges = useEditorStore(
    ({ files }) => files.find((open) => open.tabId === tabId && open.path === path)?.hasChanges ?? false,
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const uri = monaco.Uri.from({ scheme: 'server', authority: tabId, path });
    const model = monaco.editor.createModel(file.content, languageOf(path, file.content) ?? undefined, uri);
    const editor = monaco.editor.create(container, {
      model,
      theme: THEME,
      fontFamily: CODE_FONT,
      fontSize: FONT_SIZE,
      automaticLayout: true,
      fixedOverflowWidgets: true,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      // Its "Paste" needs a clipboard permission that this app gives to no page.
      contextmenu: false,
      // Otherwise it offers to remove rare characters that end a line, and the file would change.
      unusualLineTerminators: 'off',
    });
    editorRef.current = editor;
    savedRef.current = { version: file.version, modelVersion: model.getAlternativeVersionId() };
    markChanged(tabId, path, false);
    // Undoing back to the saved text counts as unchanged again.
    const changes = model.onDidChangeContent(() => {
      markChanged(tabId, path, model.getAlternativeVersionId() !== savedRef.current.modelVersion);
    });
    return () => {
      changes.dispose();
      editor.dispose();
      model.dispose();
      editorRef.current = null;
    };
  }, [tabId, path, file, markChanged]);

  useEffect(() => {
    if (isActive) editorRef.current?.focus();
  }, [isActive]);

  const saving = useMutation({
    mutationFn: async ({ isForced }: { isForced: boolean }): Promise<SavedState | null> => {
      const model = editorRef.current?.getModel();
      if (!model) return null;
      const modelVersion = model.getAlternativeVersionId();
      const { version } = await request('files:save-text', {
        sessionId: connectionId,
        path,
        content: model.getValue(monaco.editor.EndOfLinePreference.TextDefined, true),
        expectedVersion: isForced ? null : savedRef.current.version,
      });
      return { version, modelVersion };
    },
    onError: (error) => {
      if (error instanceof RequestError && error.code === 'SAVE_INTERRUPTED') wasInterruptedRef.current = true;
    },
    onSuccess: (saved) => {
      if (!saved) return;
      wasInterruptedRef.current = false;
      savedRef.current = saved;
      // The user may have gone on typing while the file was on its way.
      const current = editorRef.current?.getModel()?.getAlternativeVersionId();
      markChanged(tabId, path, current !== saved.modelVersion);
    },
  });
  const save = (): void => {
    if (hasChanges && !saving.isPending) saving.mutate({ isForced: wasInterruptedRef.current });
  };
  const error = reloadError ?? saving.error;
  const isConflict = saving.error instanceof RequestError && saving.error.code === 'FILE_CHANGED';

  return (
    <div
      className="file-editor"
      onKeyDownCapture={(event) => {
        if (!isSaveShortcut(event)) return;
        event.preventDefault();
        save();
      }}
    >
      {hasMixedLineEndings(file.content) && (
        <div className="editor-notice" role="note">
          <p>The lines of this file end in different ways. Saving makes them all the same.</p>
        </div>
      )}
      {error && (
        <div className="editor-notice" role="alert">
          <p className="error">{describeError(error)}</p>
          {isConflict && (
            <>
              <button type="button" onClick={onReload}>
                Discard mine and reload
              </button>
              <button
                type="button"
                onClick={() => {
                  saving.mutate({ isForced: true });
                }}
              >
                Overwrite with mine
              </button>
            </>
          )}
        </div>
      )}
      <div className="editor-holder" ref={containerRef} />
      <footer>
        <code title={path}>{path}</code>
        <span role="status">
          {saving.isPending ? 'Saving…' : hasChanges ? 'Not saved' : saving.isSuccess ? 'Saved' : ''}
        </span>
        <button type="button" className="primary" disabled={!hasChanges || saving.isPending} onClick={save}>
          <Save size={ICON_SIZE} aria-hidden />
          Save
          <kbd>{isMac ? '⌘S' : 'Ctrl+S'}</kbd>
        </button>
      </footer>
    </div>
  );
}

export function FileEditor(props: FileEditorProps): ReactNode {
  const { tabId, connectionId, path } = props;
  const opened = useQuery({
    queryKey: ['file-text', tabId, path],
    queryFn: () => request('files:read-text', { sessionId: connectionId, path }),
    // Never read again on its own: that would replace what the user is typing.
    staleTime: Infinity,
    gcTime: 0,
  });

  if (opened.data) {
    return (
      <LoadedEditor
        key={opened.dataUpdatedAt}
        {...props}
        file={opened.data}
        reloadError={opened.error}
        onReload={() => void opened.refetch()}
      />
    );
  }
  if (opened.error) return <FailedToLoad error={opened.error} onRetry={() => void opened.refetch()} />;
  return (
    <div className="editor-empty">
      <p>Opening…</p>
    </div>
  );
}
