import { useMutation, useQuery } from '@tanstack/react-query';
import { FolderPlus, RefreshCw, Upload } from 'lucide-react';
import { useEffect, useState, type DragEvent, type ReactNode } from 'react';

import type { EventMap, FileEntry } from '../../shared/ipc-contract.js';
import { request, unwrap } from './api-client.js';
import { describeError } from './error-messages.js';
import { joinPath, toBreadcrumbs } from './file-paths.js';
import { FileRow } from './file-row.js';
import { IconButton } from './icon-button.js';
import { NamePrompt } from './name-prompt.js';

type Progress = EventMap['transfer:progress'];
type Prompt = { type: 'create' } | { type: 'rename'; entry: FileEntry };

const PERCENT = 100;
const ICON_SIZE = 15;

function useTransferProgress(sessionId: string): Progress | null {
  const [progress, setProgress] = useState<Progress | null>(null);
  useEffect(
    () => window.desktop.subscribe('transfer:progress', (event) => { if (event.sessionId === sessionId) setProgress(event); }),
    [sessionId],
  );
  return progress;
}

function TransferStatus({ name, transferred, total }: Progress): ReactNode {
  return (
    <div className="transfer" role="status">
      <span>{name}</span>
      <span>{`${Math.floor((transferred / Math.max(total, 1)) * PERCENT)}%`}</span>
      <progress value={transferred} max={Math.max(total, 1)} />
    </div>
  );
}

export function FileBrowser({ sessionId, isVisible }: { sessionId: string; isVisible: boolean }): ReactNode {
  const [requestedPath, setRequestedPath] = useState<string | null>(null);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [isDropTarget, setIsDropTarget] = useState(false);
  const progress = useTransferProgress(sessionId);
  const listing = useQuery({
    queryKey: ['files', sessionId, requestedPath],
    queryFn: () => request('files:list', { sessionId, path: requestedPath }),
    enabled: isVisible,
  });
  const action = useMutation({
    mutationFn: (run: () => Promise<unknown>) => run(),
    onSettled: () => listing.refetch(),
  });
  const path = listing.data?.path ?? requestedPath ?? '/';
  const failure = action.error ?? listing.error;

  const drop = (event: DragEvent): void => {
    event.preventDefault();
    setIsDropTarget(false);
    const files = [...event.dataTransfer.files];
    if (files.length === 0 || !listing.data) return;
    action.mutate(async () => unwrap(await window.desktop.uploadDropped({ sessionId, directory: path }, files)));
  };

  const submitName = (name: string): void => {
    const target = joinPath(path, name);
    if (prompt?.type === 'rename') {
      const from = joinPath(path, prompt.entry.name);
      action.mutate(() => request('files:rename', { sessionId, from, to: target }));
    } else {
      action.mutate(() => request('files:create-directory', { sessionId, path: target }));
    }
    setPrompt(null);
  };

  return (
    <div
      className={isDropTarget ? 'files drop-target' : 'files'}
      hidden={!isVisible}
      onDragOver={(event) => { event.preventDefault(); setIsDropTarget(true); }}
      onDragLeave={() => { setIsDropTarget(false); }}
      onDrop={drop}
    >
      <div className="files-bar">
        <ol className="breadcrumbs" aria-label="Cale">
          {toBreadcrumbs(path).map((crumb) => (
            <li key={crumb.path}><button type="button" onClick={() => { setRequestedPath(crumb.path); }}>{crumb.label}</button></li>
          ))}
        </ol>
        <IconButton icon={RefreshCw} label="Reîncarcă lista" onClick={() => void listing.refetch()} />
        <IconButton icon={FolderPlus} label="Folder nou" onClick={() => { setPrompt({ type: 'create' }); }} />
        <button type="button" disabled={action.isPending || !listing.data} onClick={() => { action.mutate(() => request('files:upload', { sessionId, directory: path })); }}>
          <Upload size={ICON_SIZE} aria-hidden />Încarcă
        </button>
      </div>
      {failure && <p className="error" role="alert">{describeError(failure)}</p>}
      <div className="files-list">
        <table>
          <thead><tr><th>Nume</th><th className="number">Mărime</th><th className="number date">Modificat</th><th aria-label="Acțiuni" /></tr></thead>
          <tbody>
            {listing.data?.entries.map((entry) => {
              const target = joinPath(path, entry.name);
              return (
                <FileRow
                  key={entry.name}
                  entry={entry}
                  onOpen={() => { setRequestedPath(target); }}
                  onDownload={() => { action.mutate(() => request('files:download', { sessionId, path: target })); }}
                  onRename={() => { setPrompt({ type: 'rename', entry }); }}
                  onDelete={() => { action.mutate(() => request('files:delete', { sessionId, path: target, type: entry.type })); }}
                />
              );
            })}
          </tbody>
        </table>
        {listing.data?.entries.length === 0 && <p className="empty">Folder gol. Trage fișiere aici ca să le încarci.</p>}
      </div>
      {action.isPending && progress && <TransferStatus {...progress} />}
      {prompt && (
        <NamePrompt
          title={prompt.type === 'rename' ? 'Redenumește' : 'Folder nou'}
          initialName={prompt.type === 'rename' ? prompt.entry.name : ''}
          onSubmit={submitName}
          onClose={() => { setPrompt(null); }}
        />
      )}
    </div>
  );
}
