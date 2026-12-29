import { screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { describeError } from '@renderer/helpers/error-messages.js';
import { readSaved, saveSetting } from '@renderer/helpers/saved-setting.js';
import { useQuitWarning } from '@renderer/app/use-quit-warning.js';
import { useShortcuts } from '@renderer/app/use-shortcuts.js';
import { useEditorStore } from '@renderer/editor/editor-store.js';
import { useSessionStore } from '@renderer/sessions/session-store.js';
import type { AppErrorCode } from '@main/app-error.js';
import type { SshErrorCode } from '@main/ssh/ssh-errors.js';
import type { VaultErrorCode } from '@main/vault/vault-errors.js';
import { sampleHost } from '../support/samples.js';
import { show } from '../support/show.js';

/** The compiler asks for every code here, so a new one cannot be forgotten. */
const CODES: Record<AppErrorCode | SshErrorCode | VaultErrorCode, true> = {
  ALREADY_EXISTS: true,
  AUTHENTICATION_FAILED: true,
  CLOSED: true,
  CONFLICT: true,
  CORRUPTED: true,
  DATABASE_CHANGE_EXPIRED: true,
  DATABASE_CHANGE_REFUSED: true,
  DATABASE_CHANGE_UNKNOWN: true,
  DATABASE_CLOSED: true,
  DATABASE_FAILED: true,
  DATABASE_LOGIN_FAILED: true,
  DATABASE_NO_LOGIN: true,
  DATABASE_READ_ONLY: true,
  DATABASE_ROW_CHANGED: true,
  DATABASE_TOO_SLOW: true,
  FILE_BUSY: true,
  FILE_CHANGED: true,
  FILE_TOO_LARGE: true,
  GROUP_EXISTS: true,
  GROUP_NOT_FOUND: true,
  HOST_NOT_FOUND: true,
  IMPORT_EXPIRED: true,
  IMPORT_INVALID: true,
  KEY_IN_USE: true,
  LOCAL_FOLDER_UNAVAILABLE: true,
  LOCKED: true,
  MISSING_CREDENTIALS: true,
  NOT_A_FILE: true,
  NOT_FOUND: true,
  NOT_TEXT: true,
  PASSWORD_REQUIRED: true,
  REPLACE_INCOMPLETE: true,
  SAVE_INTERRUPTED: true,
  SAVE_UNDONE: true,
  SESSION_NOT_FOUND: true,
  SFTP_FAILED: true,
  SHARE_INVALID: true,
  SHARE_NOT_CHOSEN: true,
  SHARE_WRONG_PASSWORD: true,
  SOURCE_CHANGED: true,
  TOO_MANY_FILES: true,
  TOUCH_ID_NEEDS_PASSWORD: true,
  TOUCH_ID_REFUSED: true,
  TOUCH_ID_UNAVAILABLE: true,
  TRANSFER_INCOMPLETE: true,
  TRANSFER_LEFT_INCOMPLETE: true,
  TRANSFER_RUNNING: true,
  TRANSFER_STOPPED: true,
  TUNNEL_FAILED: true,
  TUNNEL_FORBIDDEN: true,
  UNREACHABLE: true,
  WEAK_PASSWORD: true,
  WRONG_PASSWORD: true,
  WRONG_RECOVERY_KEY: true,
};

describe('describeError', () => {
  it.each(Object.keys(CODES))('explains %s in words a person understands', (code) => {
    expect(describeError(new RequestError(code, 'internal text'))).not.toContain('Something went wrong');
  });

  it('repeats what the server said about a file or a query', () => {
    expect(describeError(new RequestError('SFTP_FAILED', 'Could not open /x: Permission denied'))).toBe(
      'Could not open /x: Permission denied',
    );
  });

  it('still says something about what nobody expected', () => {
    expect(describeError(new RequestError('SOURCE_CHANGED', '/home/a changed'))).toContain('/home/a');
    expect(describeError(new Error('odd'))).toBe('Something went wrong: odd');
    expect(describeError('odd')).toBe('Something went wrong.');
  });
});

describe('saved settings', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('are read again, and do no harm where nothing can be saved', () => {
    saveSetting('layout', 'table');
    expect(readSaved('layout')).toBe('table');

    const refuse = (): never => {
      throw new Error('no storage');
    };
    vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, clear: () => undefined });
    expect(() => {
      saveSetting('layout', 'json');
    }).not.toThrow();
    expect(readSaved('layout')).toBeNull();
  });
});

function Shortcuts({ isActive, onLock }: { isActive: boolean; onLock: () => void }): ReactNode {
  useShortcuts(isActive, { l: onLock });
  return <input aria-label="terminal" />;
}

describe('useShortcuts', () => {
  it('leaves plain Ctrl to the shell, and does nothing while locked', async () => {
    const onLock = vi.fn();
    const { user, showAgain } = show(<Shortcuts isActive onLock={onLock} />);
    await user.click(screen.getByLabelText('terminal'));

    await user.keyboard('{Control>}l{/Control}l');
    expect(onLock).not.toHaveBeenCalled();
    await user.keyboard('{Control>}{Shift>}L{/Shift}{/Control}');
    expect(onLock).toHaveBeenCalledOnce();

    showAgain(<Shortcuts isActive={false} onLock={onLock} />);
    await user.keyboard('{Control>}{Shift>}L{/Shift}{/Control}');
    expect(onLock).toHaveBeenCalledOnce();
  });
});

function QuitWarning(): ReactNode {
  useQuitWarning();
  return null;
}

function asksBeforeQuitting(): boolean {
  return !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
}

describe('useQuitWarning', () => {
  it('asks only while something would be lost', () => {
    const { showAgain } = show(<QuitWarning />);
    expect(asksBeforeQuitting()).toBe(false);

    useEditorStore.getState().open('tab', '/a');
    useEditorStore.getState().markChanged('tab', '/a', true);
    showAgain(<QuitWarning />);
    expect(asksBeforeQuitting()).toBe(true);

    useEditorStore.getState().markChanged('tab', '/a', false);
    showAgain(<QuitWarning />);
    expect(asksBeforeQuitting()).toBe(false);

    useSessionStore.getState().add('tab', sampleHost('web'));
    useSessionStore.getState().markCopying('tab', true);
    showAgain(<QuitWarning />);
    expect(asksBeforeQuitting()).toBe(true);
  });
});
