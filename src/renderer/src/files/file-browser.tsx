import { useMutation } from '@tanstack/react-query';
import { FolderPlus, Laptop, Server, Upload, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { FileEntry } from '@shared/ipc-contract.js';
import { request } from '../api/api-client.js';
import { IconButton } from '../ui/icon-button.js';
import { NamePrompt } from '../ui/name-prompt.js';
import { CopyButton } from './copy-button.js';
import { FileActions } from './file-actions.js';
import { FilePane } from './file-pane.js';
import { joinPath } from './file-paths.js';
import { TransferStatus } from './transfer-status.js';
import { useCopying } from './use-copying.js';
import { usePane } from './use-pane.js';
import { ErrorMessage } from '../ui/error-message.js';

type Prompt = { type: 'create' } | { type: 'rename'; entry: FileEntry };
type FileBrowserProps = {
  sessionId: string;
  title: string;
  isVisible: boolean;
  /** Shows the files of this computer next to those of the server. */
  hasComputerPane: boolean;
  /** Opens a file of the server in the editor. */
  onEdit: (path: string) => void;
  /** Tells the tab, so closing it can ask first. */
  onCopying: (isCopying: boolean) => void;
};

const ICON_SIZE = 15;

export function FileBrowser({
  sessionId,
  title,
  isVisible,
  hasComputerPane,
  onEdit,
  onCopying,
}: FileBrowserProps): ReactNode {
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const computer = usePane({
    id: `computer-${sessionId}`,
    isVisible: isVisible && hasComputerPane,
    showsHidden: false,
    load: (path) => request('files:list-local', { path }),
  });
  const server = usePane({
    id: sessionId,
    isVisible,
    showsHidden: true,
    load: (path) => request('files:list', { sessionId, path }),
  });
  const refresh = (): Promise<unknown> =>
    Promise.all([server.refresh(), ...(hasComputerPane ? [computer.refresh()] : [])]);
  const action = useMutation({ mutationFn: (start: () => Promise<unknown>) => start(), onSettled: refresh });
  const copying = useCopying({ sessionId, computer, server, refresh, onCopying, onStart: action.reset });
  const act = (start: () => Promise<unknown>): void => {
    // An older message must not hide what happens now.
    copying.reset();
    action.mutate(start);
  };
  const error = copying.error ?? action.error;

  const submitName = (name: string): void => {
    const directory = server.path;
    if (directory === null) return;
    const target = joinPath(directory, name);
    if (prompt?.type === 'rename') {
      const from = joinPath(directory, prompt.entry.name);
      act(() => request('files:rename', { sessionId, from, to: target }));
    } else {
      act(() => request('files:create-directory', { sessionId, path: target }));
    }
    setPrompt(null);
  };

  /** Files are listed only together with their folder. */
  const pathOf = ({ name }: FileEntry): string => joinPath(server.path ?? '/', name);
  const renderActions = (entry: FileEntry): ReactNode => {
    const path = pathOf(entry);
    return (
      <FileActions
        entry={entry}
        {...(!hasComputerPane && {
          onDownload: () => {
            copying.download(path);
          },
        })}
        onEdit={() => {
          onEdit(path);
        }}
        onRename={() => {
          setPrompt({ type: 'rename', entry });
        }}
        onDelete={() => {
          act(() => request('files:delete', { sessionId, path, type: entry.type }));
        }}
      />
    );
  };

  return (
    <div className="file-browser" hidden={!isVisible}>
      {error && (
        <div className="file-error">
          <ErrorMessage error={error} />
          <IconButton
            icon={X}
            label="Dismiss"
            onClick={() => {
              action.reset();
              copying.reset();
            }}
          />
        </div>
      )}
      {!error && copying.leftOut > 0 && (
        <div className="file-error">
          <p role="status">
            {`Copied. ${copying.leftOut === 1 ? '1 link was' : `${copying.leftOut} links or special files were`} left out of the folders, because they point somewhere else.`}
          </p>
          <IconButton icon={X} label="Dismiss" onClick={copying.reset} />
        </div>
      )}
      <div className="file-panes">
        {hasComputerPane && (
          <FilePane
            side="computer"
            title="This computer"
            icon={Laptop}
            pane={computer}
            onReceive={copying.receive}
            tools={
              <CopyButton
                target="server"
                selected={computer.selected}
                isBusy={copying.isPending || server.path === null}
                onCopy={copying.send}
              />
            }
          />
        )}
        <FilePane
          side="server"
          title={title}
          icon={Server}
          pane={server}
          onOpenFile={(entry) => {
            onEdit(pathOf(entry));
          }}
          renderActions={renderActions}
          {...(hasComputerPane && { onReceive: copying.send })}
          onDropFiles={copying.uploadDropped}
          tools={
            <>
              <IconButton
                icon={FolderPlus}
                label="New folder"
                disabled={server.path === null}
                onClick={() => {
                  setPrompt({ type: 'create' });
                }}
              />
              {hasComputerPane ? (
                <CopyButton
                  target="computer"
                  selected={server.selected}
                  isBusy={copying.isPending || server.path === null}
                  onCopy={copying.receive}
                />
              ) : (
                <button
                  type="button"
                  className="copy-files"
                  aria-label="Upload"
                  disabled={copying.isPending || server.path === null}
                  onClick={copying.upload}
                >
                  <Upload size={ICON_SIZE} aria-hidden />
                  <span>Upload</span>
                </button>
              )}
            </>
          }
        />
      </div>
      {copying.isPending && <TransferStatus sessionId={sessionId} />}
      {prompt && (
        <NamePrompt
          isFileName
          title={prompt.type === 'rename' ? 'Rename' : 'New folder'}
          initialName={prompt.type === 'rename' ? prompt.entry.name : ''}
          onSubmit={submitName}
          onClose={() => {
            setPrompt(null);
          }}
        />
      )}
    </div>
  );
}
