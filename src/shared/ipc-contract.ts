import type { DatabaseRequests, DatabaseResponses } from '@shared/database-contract.js';
import type { HostIcon } from '@shared/host-icons.js';
import type { HostInput, KeyInput } from '@shared/host-input.js';

export const CHANNELS = [
  'vault:status',
  'vault:create',
  'vault:unlock',
  'vault:recover',
  'vault:change-password',
  'vault:lock',
  'vault:reveal-file',
  'vault:touch-id-status',
  'vault:touch-id-enable',
  'vault:touch-id-disable',
  'vault:touch-id-unlock',
  'inventory:read',
  'inventory:save-host',
  'inventory:delete-host',
  'inventory:reveal-password',
  'inventory:save-key',
  'inventory:delete-key',
  'inventory:rename-key',
  'inventory:copy-public-key',
  'inventory:merge-key',
  'inventory:create-group',
  'inventory:rename-group',
  'inventory:delete-group',
  'inventory:move-host',
  'import:open',
  'import:apply',
  'import:cancel',
  'share:save',
  'share:choose',
  'share:open',
  'session:connect',
  'session:trust',
  'session:close',
  'session:copy-log',
  'terminal:open',
  'terminal:write',
  'terminal:resize',
  'terminal:acknowledge',
  'files:list',
  'files:list-local',
  'files:send',
  'files:receive',
  'files:stop',
  'files:read-text',
  'files:save-text',
  'files:upload',
  'files:download',
  'files:create-directory',
  'files:rename',
  'files:delete',
  'database:logins',
  'database:save-login',
  'database:forget-login',
  'database:overview',
  'database:tables',
  'database:rows',
  'database:structure',
  'database:schema',
  'database:query',
  'database:export-table',
  'database:export-query',
  'database:documents',
  'database:export-documents',
  'database:editable-table',
  'database:preview-changes',
  'database:save-changes',
  'database:run-change',
  'database:finish-change',
  'database:read-document',
  'database:save-document',
  'database:delete-document',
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
  icon: HostIcon;
  groupId: string;
  authentication: HostInput['authentication'];
  keyId: string;
};

/** Type, fingerprint and public key are empty when the saved key cannot be read. */
export type KeySummary = { id: string; label: string; type: string; fingerprint: string; publicKey: string };
export type GroupSummary = { id: string; label: string };

/** What the page may see. Private keys never leave the main process, and a password does so only when the user asks to see it. */
export type Inventory = { hosts: HostSummary[]; keys: KeySummary[]; groups: GroupSummary[] };

/** Hosts and keys that are identical to another one are found by their contents, not their name. */
type ImportStatus = 'new' | 'duplicate' | 'present' | 'unusable';

export type ImportHost = {
  id: string;
  label: string;
  hostname: string;
  port: number;
  /** Empty when Termius had none. The user then gives one for all such hosts. */
  username: string;
  group: string;
  authentication: HostInput['authentication'];
  /** The key this host brings along. Empty when it needs none, or the vault already has it. */
  keyId: string;
  status: ImportStatus;
  note: string;
};

export type ImportKey = {
  id: string;
  label: string;
  type: string;
  hostCount: number;
  status: ImportStatus;
  note: string;
};

/** What an export contains, without its passwords and private keys. */
export type ImportPreview = { hosts: ImportHost[]; keys: ImportKey[] };

export type ImportSelection = { hostIds: string[]; keyIds: string[]; groups: string[]; defaultUsername: string };

/** `isReady` is false when it is turned on, but the password is needed first. */
export type TouchIdStatus = { isAvailable: boolean; isEnabled: boolean; isReady: boolean };

export type ShareSelection = { hostIds: string[]; includesSecrets: boolean; password: string };

export type ImportReport = { hosts: number; keys: number; groups: number };

/** One line of the log shown while connecting. Never contains a password or a private key. */
export type ConnectionStep = { status: 'info' | 'done' | 'failed'; text: string; at: number };

export type ConnectResult =
  | { status: 'connected'; sessionId: string }
  | { status: 'untrusted'; reason: 'unknown' | 'changed'; fingerprint: string };

export type FileEntry = {
  name: string;
  type: 'directory' | 'file' | 'link' | 'other';
  /** What a link points to. The same as `type` for everything else. */
  resolvedType: 'directory' | 'file' | 'link' | 'other';
  size: number;
  modifiedAt: number;
  /** The usual Unix permission bits, such as 0o755. */
  permissions: number;
};

/** The version tells whether the file changed on the server since it was read. */
export type RemoteTextFile = { content: string; version: string };

export type DirectoryListing = { path: string; entries: FileEntry[] };

type SessionRef = { sessionId: string };
type RemotePath = SessionRef & { path: string };
type TerminalDimensions = SessionRef & { columns: number; rows: number };

export type RequestMap = DatabaseRequests & {
  'vault:status': null;
  'vault:create': { password: string };
  'vault:unlock': { password: string };
  'vault:recover': { recoveryKey: string; password: string };
  'vault:change-password': { currentPassword: string; newPassword: string };
  'vault:lock': null;
  'vault:reveal-file': null;
  'vault:touch-id-status': null;
  'vault:touch-id-enable': null;
  'vault:touch-id-disable': null;
  'vault:touch-id-unlock': null;
  'inventory:read': null;
  'inventory:save-host': HostInput;
  'inventory:delete-host': { id: string };
  'inventory:reveal-password': { id: string };
  'inventory:save-key': KeyInput;
  'inventory:delete-key': { id: string };
  'inventory:rename-key': { id: string; label: string };
  'inventory:copy-public-key': { id: string };
  'inventory:merge-key': { id: string };
  'inventory:create-group': { label: string };
  'inventory:rename-group': GroupSummary;
  'inventory:delete-group': { id: string };
  'inventory:move-host': { hostId: string; groupId: string };
  'import:open': null;
  'import:apply': ImportSelection;
  'import:cancel': null;
  'share:save': ShareSelection;
  'share:choose': null;
  'share:open': { password: string };
  'session:connect': { hostId: string };
  'session:trust': { hostId: string; fingerprint: string };
  'session:close': SessionRef;
  'session:copy-log': { text: string };
  'terminal:open': TerminalDimensions;
  'terminal:write': SessionRef & { data: string };
  'terminal:resize': TerminalDimensions;
  'terminal:acknowledge': SessionRef & { bytes: number };
  'files:list': SessionRef & { path: string | null };
  /** Names, sizes and dates only. The contents of local files never reach the page. */
  'files:list-local': { path: string | null };
  'files:send': SessionRef & { localPaths: string[]; directory: string };
  'files:receive': SessionRef & { remotePaths: string[]; localDirectory: string };
  'files:stop': SessionRef;
  'files:read-text': RemotePath;
  /** Without an expected version the file is replaced whatever it contains now. */
  'files:save-text': RemotePath & { content: string; expectedVersion: string | null };
  'files:upload': SessionRef & { directory: string };
  'files:download': RemotePath;
  'files:create-directory': RemotePath;
  'files:rename': SessionRef & { from: string; to: string };
  'files:delete': RemotePath & { type: FileEntry['type'] };
};

/** Links and other special files inside a copied folder are not copied, and the user has to know. */
export type CopyReport = { leftOut: number };

type ResponsesWithValue = DatabaseResponses & {
  'vault:status': { exists: boolean; unlocked: boolean };
  'vault:create': { recoveryKey: string };
  'vault:recover': { recoveryKey: string };
  'vault:change-password': { recoveryKey: string };
  'vault:touch-id-status': TouchIdStatus;
  'inventory:read': Inventory;
  /** Null when the user refuses in the system dialog, or the host has no password. */
  'inventory:reveal-password': { password: string } | null;
  'inventory:save-key': { id: string };
  'inventory:create-group': { id: string };
  'import:open': ImportPreview | null;
  'import:apply': ImportReport;
  /** False when the user closed the system window without saving. */
  'share:save': { isSaved: boolean };
  /** The name of the chosen file, which stays in the main process. */
  'share:choose': { name: string } | null;
  'share:open': ImportPreview;
  'session:connect': ConnectResult;
  'files:list': DirectoryListing;
  'files:list-local': DirectoryListing;
  'files:send': CopyReport;
  'files:receive': CopyReport;
  'files:upload': CopyReport;
  'files:read-text': RemoteTextFile;
  'files:save-text': { version: string };
};

export type ResponseMap = {
  [C in Channel]: C extends keyof ResponsesWithValue ? ResponsesWithValue[C] : null;
};

/** Electron strips everything but the message from thrown errors, so failures travel as data. */
export type Result<Value> = { ok: true; value: Value } | { ok: false; code: string; message: string };

export type EventMap = {
  'vault:locked': null;
  /** Whether this computer is in any network. Repeated every few seconds, also without a change. */
  'network:status': { hasNetwork: boolean };
  'terminal:data': SessionRef & { data: Uint8Array };
  /** Lost means that neither the user nor the shell ended it. */
  'session:closed': SessionRef & { wasLost: boolean };
  'session:progress': { hostId: string; step: ConnectionStep };
  /** `index` counts the files of one copy from 1 to `count`. The bytes are those of the whole copy. */
  'transfer:progress': SessionRef & {
    name: string;
    index: number;
    count: number;
    transferred: number;
    total: number;
  };
};

export type EventName = keyof EventMap;

export type DesktopApi = {
  request: <C extends Channel>(channel: C, payload: RequestMap[C]) => Promise<Result<ResponseMap[C]>>;
  subscribe: <E extends EventName>(event: E, listener: (payload: EventMap[E]) => void) => () => void;
  uploadDropped: (target: { sessionId: string; directory: string }, files: File[]) => Promise<Result<CopyReport>>;
};
