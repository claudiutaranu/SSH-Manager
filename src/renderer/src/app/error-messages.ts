import { RequestError } from './api-client.js';

const MESSAGES: Readonly<Record<string, string>> = {
  WRONG_PASSWORD: 'Wrong password.',
  WRONG_RECOVERY_KEY: 'Wrong recovery key. Check every group.',
  WEAK_PASSWORD: 'The password needs at least 12 characters.',
  CORRUPTED: 'The vault file is damaged. Restore a copy from the “backups” folder.',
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
  PASSWORD_REQUIRED: 'Enter the password for this host.',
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
  TRANSFER_STOPPED: 'Copying was stopped. The files that were already copied are still there.',
  TRANSFER_LEFT_INCOMPLETE:
    'Copying ended while a file on the server was being replaced. That file may be incomplete: copy it again.',
  NOT_TEXT: 'This is not a text file, so it cannot be edited here.',
  FILE_TOO_LARGE: 'This file is too large to edit here. Copy it to your computer instead.',
  SAVE_INTERRUPTED:
    'Saving was cut off, so the file on the server may be incomplete. Your text is still here: keep it open and save again.',
  ALREADY_EXISTS: 'Something with this name already exists there.',
  FILE_CHANGED: 'The file was changed on the server after you opened it.',
  TRANSFER_INCOMPLETE: 'The transfer is incomplete. Try again.',
};

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return 'Something went wrong.';
  const known = error instanceof RequestError ? MESSAGES[error.code] : undefined;
  return known ?? `Something went wrong: ${error.message}`;
}
