import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';

import { CHANNELS, DROPPED_FILES_CHANNEL, type DesktopApi } from '@shared/ipc-contract.js';

const allowedChannels = new Set<string>(CHANNELS);
const allowedEvents = new Set([
  'vault:locked',
  'network:status',
  'terminal:data',
  'session:closed',
  'session:progress',
  'transfer:progress',
]);

function assertAllowed(name: string, allowed: ReadonlySet<string>): void {
  if (!allowed.has(name)) throw new Error(`Unknown channel: ${name}`);
}

const api: DesktopApi = {
  request: (channel, payload) => {
    assertAllowed(channel, allowedChannels);
    return ipcRenderer.invoke(channel, payload);
  },
  subscribe: (event, listener) => {
    assertAllowed(event, allowedEvents);
    const forward = (_event: IpcRendererEvent, payload: Parameters<typeof listener>[0]): void => {
      listener(payload);
    };
    ipcRenderer.on(event, forward);
    return () => {
      ipcRenderer.removeListener(event, forward);
    };
  },
  uploadDropped: (target, files) =>
    // Only a file the user really dropped has a path here; the page cannot make one up.
    ipcRenderer.invoke(DROPPED_FILES_CHANNEL, {
      ...target,
      localPaths: files.map((file) => webUtils.getPathForFile(file)),
    }),
};

contextBridge.exposeInMainWorld('desktop', api);
