import { useMutation } from '@tanstack/react-query';

import type { CopyReport, FileEntry } from '@shared/ipc-contract.js';
import { request, unwrap } from '../api/api-client.js';
import { joinPath } from './file-paths.js';
import type { Pane } from './use-pane.js';

type CopyingOptions = {
  sessionId: string;
  computer: Pane;
  server: Pane;
  refresh: () => Promise<unknown>;
  /** Tells the tab, so closing it can ask first. */
  onCopying: (isCopying: boolean) => void;
  /** Runs first, so an older error never hides what happens now. */
  onStart: () => void;
};

type Copying = {
  isPending: boolean;
  error: Error | null;
  /** How many links inside the folders of the last copy were not copied. */
  leftOut: number;
  reset: () => void;
  /** Copies what is selected on this computer to the server. */
  send: () => void;
  /** Copies what is selected on the server to this computer. */
  receive: () => void;
  /** Asks what to upload. */
  upload: () => void;
  uploadDropped: (files: File[]) => void;
  /** Asks where to save the file. */
  download: (path: string) => void;
};

export function canCopy(selected: readonly FileEntry[]): boolean {
  return (
    selected.length > 0 && selected.every(({ resolvedType }) => resolvedType === 'file' || resolvedType === 'directory')
  );
}

/** Every way of moving files between the two sides, one copy at a time. */
export function useCopying({ sessionId, computer, server, refresh, onCopying, onStart }: CopyingOptions): Copying {
  /** Unknown until the server has answered. Nothing may go anywhere by guessing. */
  const directory = server.path;
  const copying = useMutation({
    mutationFn: (copy: () => Promise<CopyReport | null>) => copy(),
    onMutate: () => {
      onCopying(true);
    },
    onSettled: () => {
      onCopying(false);
      return refresh();
    },
  });
  /** A second copy would take the place of the first here, and its progress and Stop button would be gone. */
  const start = (copy: () => Promise<CopyReport | null>): void => {
    if (copying.isPending) return;
    onStart();
    copying.mutate(copy);
  };

  return {
    isPending: copying.isPending,
    error: copying.error,
    leftOut: copying.data?.leftOut ?? 0,
    reset: copying.reset,
    send: () => {
      const { path, selected } = computer;
      if (path === null || directory === null || !canCopy(selected)) return;
      const localPaths = selected.map(({ name }) => joinPath(path, name));
      start(() => request('files:send', { sessionId, localPaths, directory }));
    },
    receive: () => {
      const localDirectory = computer.path;
      if (localDirectory === null || directory === null || !canCopy(server.selected)) return;
      const remotePaths = server.selected.map(({ name }) => joinPath(directory, name));
      start(() => request('files:receive', { sessionId, remotePaths, localDirectory }));
    },
    upload: () => {
      if (directory !== null) start(() => request('files:upload', { sessionId, directory }));
    },
    uploadDropped: (files) => {
      if (directory !== null)
        start(async () => unwrap(await window.desktop.uploadDropped({ sessionId, directory }, files)));
    },
    download: (path) => {
      start(() => request('files:download', { sessionId, path }));
    },
  };
}
