import { X } from 'lucide-react';
import { lazy, Suspense, useState, type ReactNode } from 'react';

import { ConfirmDialog } from '../ui/confirm-dialog.js';
import { IconButton } from '../ui/icon-button.js';
import { useEditorStore, type OpenFile } from './editor-store.js';

/** Loaded with the first file, because the editor is larger than the rest of the app together. */
const FileEditor = lazy(async () => ({ default: (await import('./file-editor.js')).FileEditor }));

type EditorPanelProps = { tabId: string; connectionId: string; isVisible: boolean; isActive: boolean };

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

export function EditorPanel({ tabId, connectionId, isVisible, isActive }: EditorPanelProps): ReactNode {
  const { files: allFiles, activePaths, open, close } = useEditorStore();
  const [closing, setClosing] = useState<OpenFile | null>(null);
  const files = allFiles.filter((file) => file.tabId === tabId);
  const activePath = activePaths[tabId];

  return (
    <div className="editor-panel" hidden={!isVisible}>
      {files.length === 0 && (
        <div className="editor-empty">
          <p>Double-click a file on the left to edit it here.</p>
        </div>
      )}
      {files.length > 0 && (
        <div className="tabs editor-tabs" role="tablist" aria-label="Open files">
          {files.map((file) => {
            const { path, hasChanges } = file;
            const isCurrent = path === activePath;
            return (
              <div key={path} className={isCurrent ? 'tab active' : 'tab'}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isCurrent}
                  title={path}
                  onClick={() => {
                    open(tabId, path);
                  }}
                >
                  {nameOf(path)}
                  {hasChanges && <i className="unsaved" role="img" aria-label="Not saved" />}
                </button>
                <IconButton
                  icon={X}
                  label={`Close ${nameOf(path)}`}
                  onClick={() => {
                    if (hasChanges) setClosing(file);
                    else close(tabId, path);
                  }}
                />
              </div>
            );
          })}
        </div>
      )}
      {/* Each file keeps an editor of its own, so its history and position are there when it is shown again. */}
      {files.map(({ path }) => (
        <div key={path} className="editor-file" hidden={path !== activePath}>
          <Suspense fallback={<p className="editor-empty">Opening…</p>}>
            <FileEditor
              tabId={tabId}
              connectionId={connectionId}
              path={path}
              isActive={isActive && isVisible && path === activePath}
            />
          </Suspense>
        </div>
      ))}
      {closing && (
        <ConfirmDialog
          title={`Close ${nameOf(closing.path)}?`}
          text="Your changes are not saved on the server and will be lost."
          action="Close without saving"
          onConfirm={() => {
            close(tabId, closing.path);
            setClosing(null);
          }}
          onClose={() => {
            setClosing(null);
          }}
        />
      )}
    </div>
  );
}
