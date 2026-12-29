import { RequestError } from '../api/api-client.js';

const MESSAGES: Readonly<Record<string, string>> = {
  WRONG_PASSWORD: 'Wrong password.',
  WRONG_RECOVERY_KEY: 'Wrong recovery key. Check every group.',
  WEAK_PASSWORD: 'The password needs at least 12 characters.',
  CORRUPTED: 'The vault file is damaged. Restore a copy from the “backups” folder.',
  NOT_FOUND: 'The vault file is not there any more. Restore a copy from the “backups” folder.',
  CONFLICT: 'The vault was changed elsewhere. Lock the app, then unlock it again.',
  LOCKED: 'The app is locked.',
  AUTHENTICATION_FAILED: 'The server rejected the username, password or key.',
  MISSING_CREDENTIALS: 'The private key or passphrase is not valid, or the SSH agent is not running.',
  UNREACHABLE: 'The server is not responding. Check the address, the port and your connection.',
  SESSION_NOT_FOUND: 'Connection closed.',
  CLOSED: 'Connection closed.',
  GROUP_EXISTS: 'A group with this name already exists.',
  GROUP_NOT_FOUND: 'The group no longer exists.',
  KEY_IN_USE: 'At least one host still uses this key.',
  PASSWORD_REQUIRED: 'Enter the password again for this address.',
  HOST_NOT_FOUND: 'The host no longer exists.',
  IMPORT_INVALID: 'There is no usable export.json in that folder. Choose the folder made by termius-export.',
  IMPORT_EXPIRED: 'The export is no longer open. Choose the folder again.',
  LOCAL_FOLDER_UNAVAILABLE:
    'This folder cannot be opened. On a Mac, allow it in System Settings → Privacy & Security → Files and Folders.',
  TOUCH_ID_UNAVAILABLE: 'This computer has no Touch ID, or no fingerprint is set up.',
  TOUCH_ID_NEEDS_PASSWORD: 'Enter your master password this time. Touch ID works again after that.',
  TOUCH_ID_REFUSED: 'Touch ID was cancelled.',
  SHARE_INVALID: 'This file was not made by SSH Manager, or it is damaged.',
  SHARE_WRONG_PASSWORD: 'Wrong password for this file.',
  SHARE_NOT_CHOSEN: 'Choose the file again.',
  NOT_A_FILE: 'This cannot be copied.',
  TOO_MANY_FILES: 'There are too many files in these folders. Pack them into an archive and copy that.',
  TRANSFER_RUNNING: 'Another copy is still running on this connection. Wait for it to finish, or stop it.',
  FILE_BUSY: 'This file is being written by another copy or tab right now. Wait for it to finish.',
  TRANSFER_STOPPED: 'Copying was stopped. The files that were already copied are still there.',
  NOT_TEXT: 'This is not a text file, so it cannot be edited here.',
  FILE_TOO_LARGE: 'This file is too large to edit here. Copy it to your computer instead.',
  SAVE_INTERRUPTED:
    'Saving was cut off, so the file on the server may be incomplete. Your text is still here: keep it open and save again.',
  SAVE_UNDONE:
    'Saving did not work, so the file on the server is as it was before. Its disk may be full, or the connection was lost. Your text is still here.',
  ALREADY_EXISTS: 'Something with this name already exists there.',
  FILE_CHANGED: 'The file was changed on the server after you opened it.',
  TUNNEL_FORBIDDEN:
    'This SSH server does not allow tunnels. Turn on AllowTcpForwarding in its sshd_config to reach the database.',
  TUNNEL_FAILED:
    'Nothing answers at this address and port. If the database runs on this same server, use 127.0.0.1 as the address.',
  DATABASE_NO_LOGIN: 'Enter the database login first.',
  DATABASE_LOGIN_FAILED: 'The database rejected this username or password.',
  DATABASE_READ_ONLY:
    'Only queries that read are possible here. “Allow changes” in “Change login” adds INSERT, UPDATE and DELETE, nothing else.',
  DATABASE_TOO_SLOW:
    'The query was stopped because it took too long. Ask for less, for example with a filter or a limit.',
  DATABASE_CLOSED: 'The database closed the connection. Try again.',
  DATABASE_CHANGE_EXPIRED: 'This change was already undone, so nothing was saved. Run it again if you still want it.',
  TRANSFER_INCOMPLETE: 'The transfer is incomplete. Try again.',
};

/** What the main process says about a query or a file is more useful than anything written here. */
const EXPLAINED_BY_SERVER = new Set([
  'DATABASE_FAILED',
  'DATABASE_ROW_CHANGED',
  'DATABASE_CHANGE_REFUSED',
  'DATABASE_CHANGE_UNKNOWN',
  'SFTP_FAILED',
  'SOURCE_CHANGED',
  'TRANSFER_LEFT_INCOMPLETE',
  'REPLACE_INCOMPLETE',
]);

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'Something went wrong.';
  if (error instanceof RequestError && EXPLAINED_BY_SERVER.has(error.code)) return error.message;
  const known = error instanceof RequestError ? MESSAGES[error.code] : undefined;
  return known ?? `Something went wrong: ${error.message}`;
}
