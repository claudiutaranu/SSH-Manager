import { useMutation } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  CodeXml,
  Download,
  FolderPlus,
  Laptop,
  Pencil,
  Server,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type { FileEntry } from '@shared/ipc-contract.js';
import { request, unwrap } from '../app/api-client.js';
import { describeError } from '../app/error-messages.js';
import { IconButton } from '../ui/icon-button.js';
import { NamePrompt } from '../ui/name-prompt.js';
import { FilePane } from './file-pane.js';
import { joinPath } from './file-paths.js';
import { TransferStatus } from './transfer-status.js';
import { usePane } from './use-pane.js';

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
type CopyButtonProps = { target: 'computer' | 'server'; selected: FileEntry[]; isBusy: boolean; onCopy: () => void };

const ICON_SIZE = 15;

function canCopy(selected: FileEntry[]): boolean {
  return (
    selected.length > 0 && selected.every(({ resolvedType }) => resolvedType === 'file' || resolvedType === 'directory')
  );
}

function CopyButton({ target, selected, isBusy, onCopy }: CopyButtonProps): ReactNode {
  const place = target === 'server' ? 'server' : 'computer';
  return (
    <button
      type="button"
      className="copy-files"
      disabled={isBusy || !canCopy(selected)}
      title="You can also drag files and folders to the other side"
      onClick={onCopy}
    >
      {target === 'computer' && <ArrowLeft size={ICON_SIZE} aria-hidden />}
      {`Copy to ${place}`}
      {target === 'server' && <ArrowRight size={ICON_SIZE} aria-hidden />}
    </button>
  );
}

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
  const run = { mutationFn: (start: () => Promise<unknown>) => start(), onSettled: refresh };
  const action = useMutation(run);
  const copying = useMutation({
    ...run,
    onMutate: () => {
      onCopying(true);
    },
    onSettled: () => {
      onCopying(false);
      return refresh();
    },
  });
  const error = copying.error ?? action.error;
  const directory = server.path ?? '/';
  /** A second copy would take the place of the first here, and its progress and Stop button would be gone. */
  const startCopy = (start: () => Promise<unknown>): void => {
    if (!copying.isPending) copying.mutate(start);
  };

  const send = (): void => {
    if (computer.path === null || !canCopy(computer.selected)) return;
    const localPaths = computer.selected.map(({ name }) => joinPath(computer.path ?? '', name));
    startCopy(() => request('files:send', { sessionId, localPaths, directory }));
  };
  const receive = (): void => {
    const localDirectory = computer.path;
    if (localDirectory === null || !canCopy(server.selected)) return;
    const remotePaths = server.selected.map(({ name }) => joinPath(directory, name));
    startCopy(() => request('files:receive', { sessionId, remotePaths, localDirectory }));
  };
  const submitName = (name: string): void => {
    const target = joinPath(directory, name);
    if (prompt?.type === 'rename') {
      const from = joinPath(directory, prompt.entry.name);
      action.mutate(() => request('files:rename', { sessionId, from, to: target }));
    } else {
      action.mutate(() => request('files:create-directory', { sessionId, path: target }));
    }
    setPrompt(null);
  };

  const renderActions = (entry: FileEntry): ReactNode => {
    const path = joinPath(directory, entry.name);
    return (
      <>
        {entry.resolvedType === 'file' && !hasComputerPane && (
          <IconButton
            icon={Download}
            label={`Download ${entry.name}`}
            onClick={() => {
              startCopy(() => request('files:download', { sessionId, path }));
            }}
          />
        )}
        {entry.resolvedType === 'file' && (
          <IconButton
            icon={CodeXml}
            label={`Edit ${entry.name}`}
            onClick={() => {
              onEdit(path);
            }}
          />
        )}
        <IconButton
          icon={Pencil}
          label={`Rename ${entry.name}`}
          onClick={() => {
            setPrompt({ type: 'rename', entry });
          }}
        />
        <IconButton
          icon={Trash2}
          label={`Delete ${entry.name}`}
          onClick={() => {
            action.mutate(() => request('files:delete', { sessionId, path, type: entry.type }));
          }}
        />
      </>
    );
  };

  return (
    <div className="file-browser" hidden={!isVisible}>
      {error && (
        <div className="file-error">
          <p className="error" role="alert">
            {describeError(error)}
          </p>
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
      <div className="file-panes">
        {hasComputerPane && (
          <FilePane
            side="computer"
            title="This computer"
            icon={Laptop}
            pane={computer}
            onReceive={receive}
            tools={<CopyButton target="server" selected={computer.selected} isBusy={copying.isPending} onCopy={send} />}
          />
        )}
        <FilePane
          side="server"
          title={title}
          icon={Server}
          pane={server}
          onOpenFile={(entry) => {
            onEdit(joinPath(directory, entry.name));
          }}
          renderActions={renderActions}
          {...(hasComputerPane && { onReceive: send })}
          onDropFiles={(files) => {
            startCopy(async () => unwrap(await window.desktop.uploadDropped({ sessionId, directory }, files)));
          }}
          tools={
            <>
              <IconButton
                icon={FolderPlus}
                label="New folder"
                onClick={() => {
                  setPrompt({ type: 'create' });
                }}
              />
              {hasComputerPane ? (
                <CopyButton target="computer" selected={server.selected} isBusy={copying.isPending} onCopy={receive} />
              ) : (
                <button
                  type="button"
                  className="copy-files"
                  disabled={copying.isPending || server.path === null}
                  onClick={() => {
                    startCopy(() => request('files:upload', { sessionId, directory }));
                  }}
                >
                  <Upload size={ICON_SIZE} aria-hidden />
                  Upload
                </button>
              )}
            </>
          }
        />
      </div>
      {copying.isPending && <TransferStatus sessionId={sessionId} />}
      {prompt && (
        <NamePrompt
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
