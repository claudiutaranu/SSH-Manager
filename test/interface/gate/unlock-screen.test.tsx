import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { RecoveryKeyNotice } from '@renderer/gate/recovery-key-notice.js';
import { UnlockScreen } from '@renderer/gate/unlock-screen.js';
import { installDesktop } from '../support/fake-desktop.js';
import { show } from '../support/show.js';

const GOOD = 'four random words here';
const NO_TOUCH_ID = { isAvailable: false, isEnabled: false, isReady: false };

describe('UnlockScreen', () => {
  it('creates a vault only with a long password, typed twice the same', async () => {
    const desktop = installDesktop({ 'vault:create': () => ({ recoveryKey: 'AAAA-BBBB' }) });
    const onUnlocked = vi.fn<(recoveryKey: string | null) => Promise<void>>().mockResolvedValue();
    const { user } = show(<UnlockScreen vaultExists={false} onUnlocked={onUnlocked} />);
    const create = screen.getByRole('button', { name: 'Create vault' });
    const first = screen.getByLabelText(/New master password/);
    const second = screen.getByLabelText(/Repeat password/);

    await user.type(first, 'short');
    await user.type(second, 'short{Enter}');
    expect(create).toHaveProperty('disabled', true);

    await user.clear(first);
    await user.type(first, GOOD);
    expect(screen.getByText('The passwords do not match.')).toBeDefined();
    await user.type(second, '{Enter}');
    expect(desktop.requestsTo('vault:create')).toEqual([]);

    await user.clear(second);
    await user.type(second, `${GOOD}{Enter}`);
    expect(desktop.requestsTo('vault:create')).toEqual([{ password: GOOD }]);
    await waitFor(() => {
      expect(onUnlocked.mock.lastCall?.[0]).toBe('AAAA-BBBB');
    });
  });

  it('says that the password is wrong, and lets the user try again', async () => {
    const desktop = installDesktop({
      'vault:touch-id-status': () => NO_TOUCH_ID,
      'vault:unlock': () => {
        throw new RequestError('WRONG_PASSWORD', 'internal text');
      },
    });
    const onUnlocked = vi.fn<(recoveryKey: string | null) => Promise<void>>().mockResolvedValue();
    const { user } = show(<UnlockScreen vaultExists onUnlocked={onUnlocked} />);

    await user.type(screen.getByLabelText('Master password'), 'x{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong password.');
    expect(onUnlocked).not.toHaveBeenCalled();

    desktop.answer({ 'vault:unlock': () => null });
    await user.type(screen.getByLabelText('Master password'), 'y{Enter}');
    await waitFor(() => {
      expect(onUnlocked).toHaveBeenCalledOnce();
    });
    expect(desktop.requestsTo('vault:unlock')).toEqual([{ password: 'x' }, { password: 'xy' }]);
  });

  it('offers Touch ID only when it would work', async () => {
    const desktop = installDesktop({ 'vault:touch-id-status': () => NO_TOUCH_ID, 'vault:touch-id-unlock': () => null });
    const onUnlocked = vi.fn<(recoveryKey: string | null) => Promise<void>>().mockResolvedValue();
    show(<UnlockScreen vaultExists onUnlocked={onUnlocked} />);
    await waitFor(() => {
      expect(desktop.requestsTo('vault:touch-id-status')).toHaveLength(1);
    });
    expect(screen.queryByRole('button', { name: /Touch ID/ })).toBeNull();

    desktop.answer({ 'vault:touch-id-status': () => ({ isAvailable: true, isEnabled: true, isReady: true }) });
    const { user } = show(<UnlockScreen vaultExists onUnlocked={onUnlocked} />);
    await user.click(await screen.findByRole('button', { name: /Touch ID/ }));
    await waitFor(() => {
      expect(onUnlocked).toHaveBeenCalledOnce();
    });
  });

  it('gets back in with the recovery key and a new password', async () => {
    const desktop = installDesktop({
      'vault:touch-id-status': () => NO_TOUCH_ID,
      'vault:recover': () => ({ recoveryKey: 'NEW-KEY' }),
    });
    const { user } = show(<UnlockScreen vaultExists onUnlocked={() => Promise.resolve()} />);

    await user.click(screen.getByRole('button', { name: 'Forgot password' }));
    await user.type(screen.getByLabelText('Recovery key'), 'OLD-KEY');
    await user.type(screen.getByLabelText(/New master password/), GOOD);
    await user.type(screen.getByLabelText(/Repeat password/), `${GOOD}{Enter}`);

    expect(desktop.requestsTo('vault:recover')).toEqual([{ recoveryKey: 'OLD-KEY', password: GOOD }]);
  });
});

describe('RecoveryKeyNotice', () => {
  it('goes on only after the end of the key was typed', async () => {
    const onConfirmed = vi.fn();
    const { user } = show(<RecoveryKeyNotice recoveryKey="AAAA-BBBB-CCCC-DDDD" onConfirmed={onConfirmed} />);
    const answer = screen.getByRole('textbox');

    await user.type(answer, 'AAAA BBBB{Enter}');
    expect(onConfirmed).not.toHaveBeenCalled();

    await user.clear(answer);
    await user.type(answer, 'cccc dddd{Enter}');
    expect(onConfirmed).toHaveBeenCalledOnce();
  });
});
