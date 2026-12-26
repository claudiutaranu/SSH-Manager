import type { HostInput, KeyInput } from './host-input.js';

export const CHANNELS = [
  'vault:status', 'vault:create', 'vault:unlock', 'vault:recover', 'vault:change-password', 'vault:lock',
  'vault:reveal-file', 'inventory:read', 'inventory:save-host', 'inventory:delete-host', 'inventory:save-key',
  'inventory:delete-key', 'inventory:import', 'session:connect', 'session:trust', 'session:close',
  'terminal:open', 'terminal:write', 'terminal:resize', 'terminal:acknowledge', 'files:list', 'files:upload',
  'files:download', 'files:create-directory', 'files:rename', 'files:delete',
] as const;

export type Channel = (typeof CHANNELS)[number];

/** Used only by the preload script, which turns dropped files into paths. Not reachable from the page. */
export const DROPPED_FILES_CHANNEL = 'files:upload-dropped';

export type HostSummary = {
  id: string;
  label: string;
  hostname: string;
  port: number;
  username: string;
  folder: string;
  authentication: HostInput['authentication'];
  keyId: string;
};

export type KeySummary = { id: string; label: string };

/** What the page may see. Passwords and private keys never leave the main process. */
export type Inventory = { hosts: HostSummary[]; keys: KeySummary[] };

export type ImportReport = { imported: number; skipped: string[] };

export type ConnectResult =
  | { status: 'connected'; sessionId: string }
  | { status: 'untrusted'; fingerprint: string };

export type FileEntry = {
  name: string;
  type: 'directory' | 'file' | 'link' | 'other';
  size: number;
  modifiedAt: number;
};

export type DirectoryListing = { path: string; entries: FileEntry[] };

type SessionRef = { sessionId: string };
type RemotePath = SessionRef & { path: string };
type TerminalDimensions = SessionRef & { columns: number; rows: number };

export type RequestMap = {
  'vault:status': null;
  'vault:create': { password: string };
  'vault:unlock': { password: string };
  'vault:recover': { recoveryKey: string; password: string };
  'vault:change-password': { currentPassword: string; newPassword: string };
  'vault:lock': null;
  'vault:reveal-file': null;
  'inventory:read': null;
  'inventory:save-host': HostInput;
  'inventory:delete-host': { id: string };
  'inventory:save-key': KeyInput;
  'inventory:delete-key': { id: string };
  'inventory:import': null;
  'session:connect': { hostId: string };
  'session:trust': { hostId: string; fingerprint: string };
  'session:close': SessionRef;
  'terminal:open': TerminalDimensions;
  'terminal:write': SessionRef & { data: string };
  'terminal:resize': TerminalDimensions;
  'terminal:acknowledge': SessionRef & { bytes: number };
  'files:list': SessionRef & { path: string | null };
  'files:upload': SessionRef & { directory: string };
  'files:download': RemotePath;
  'files:create-directory': RemotePath;
  'files:rename': SessionRef & { from: string; to: string };
  'files:delete': RemotePath & { type: FileEntry['type'] };
};

type ResponsesWithValue = {
  'vault:status': { exists: boolean; unlocked: boolean };
  'vault:create': { recoveryKey: string };
  'vault:recover': { recoveryKey: string };
  'vault:change-password': { recoveryKey: string };
  'inventory:read': Inventory;
  'inventory:import': ImportReport | null;
  'session:connect': ConnectResult;
  'files:list': DirectoryListing;
};

export type ResponseMap = {
  [C in Channel]: C extends keyof ResponsesWithValue ? ResponsesWithValue[C] : null;
};

/** Electron strips everything but the message from thrown errors, so failures travel as data. */
export type Result<Value> = { ok: true; value: Value } | { ok: false; code: string; message: string };

export type EventMap = {
  'vault:locked': null;
  'terminal:data': SessionRef & { data: Uint8Array };
  'session:closed': SessionRef;
  'transfer:progress': SessionRef & { name: string; transferred: number; total: number };
};

export type EventName = keyof EventMap;

export type DesktopApi = {
  request: <C extends Channel>(channel: C, payload: RequestMap[C]) => Promise<Result<ResponseMap[C]>>;
  subscribe: <E extends EventName>(event: E, listener: (payload: EventMap[E]) => void) => () => void;
  uploadDropped: (target: { sessionId: string; directory: string }, files: File[]) => Promise<Result<null>>;
};
