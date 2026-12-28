import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { KeyForm } from '@renderer/keys/key-form.js';
import { KeysPage } from '@renderer/keys/keys-page.js';
import { SettingsModal } from '@renderer/settings/settings-modal.js';
import { TouchIdSection } from '@renderer/settings/touch-id-section.js';
import { installDesktop } from '../support/fake-desktop.js';
import { INVENTORY, sampleHost } from '../support/samples.js';
import { show } from '../support/show.js';

const GOOD = 'four random words here';

describe('SettingsModal', () => {
  it('changes the master password only when the new one was typed twice the same', async () => {
    const desktop = installDesktop({ 'vault:change-password': () => ({ recoveryKey: 'NEW-KEY' }) });
    const onNewRecoveryKey = vi.fn();
    const { user } = show(
      <SettingsModal initialSection="password" onClose={vi.fn()} onNewRecoveryKey={onNewRecoveryKey} />,
    );

    await user.type(screen.getByLabelText('Current password'), 'old');
    await user.type(screen.getByLabelText(/^New password/), GOOD);
    await user.type(screen.getByLabelText(/^Repeat password/), 'four random words hre{Enter}');
    expect(screen.getByText('The passwords do not match.')).toBeDefined();
    expect(desktop.requestsTo('vault:change-password')).toEqual([]);

    await user.clear(screen.getByLabelText(/^Repeat password/));
    await user.type(screen.getByLabelText(/^Repeat password/), `${GOOD}{Enter}`);
    await waitFor(() => {
      expect(onNewRecoveryKey).toHaveBeenCalledExactlyOnceWith('NEW-KEY');
    });
    expect(desktop.requestsTo('vault:change-password')).toEqual([{ currentPassword: 'old', newPassword: GOOD }]);
  });
});

describe('KeysPage', () => {
  it('says who uses a key and which ones are the same, and renames one to a name with a slash', async () => {
    const desktop = installDesktop({ 'inventory:rename-key': () => null });
    const [key] = INVENTORY.keys;
    if (!key) throw new Error('No key');
    const inventory = {
      ...INVENTORY,
      keys: [key, { ...key, id: 'copy', label: 'copy' }],
      hosts: [sampleHost('web-1', { authentication: 'key', keyId: key.id })],
    };
    const { user } = show(<KeysPage inventory={inventory} />);
    expect(screen.getByText('Used by web-1')).toBeDefined();
    expect(screen.getAllByText('Identical to 1 other key')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Rename ops' }));
    const prompt = within(screen.getByRole('dialog', { name: 'Rename key' }));
    await user.type(prompt.getByRole('textbox'), ' / test{Enter}');

    expect(desktop.requestsTo('inventory:rename-key')).toEqual([{ id: key.id, label: 'ops / test' }]);
  });
});

describe('KeyForm', () => {
  it('keeps a key that was refused, and forgets it once it is saved', async () => {
    const desktop = installDesktop({
      'inventory:save-key': () => {
        throw new RequestError('MISSING_CREDENTIALS', 'internal text');
      },
    });
    const onSaved = vi.fn();
    const { user } = show(<KeyForm onSaved={onSaved} />);
    const add = screen.getByRole('button', { name: 'Add key' });
    await user.click(add);
    expect(desktop.requestsTo('inventory:save-key')).toEqual([]);

    await user.type(screen.getByLabelText(/^Key name/), 'ops');
    await user.type(screen.getByLabelText(/^Private key/), 'a private key');
    await user.type(screen.getByLabelText(/^Passphrase/), 'wrong');
    await user.click(add);
    expect((await screen.findByRole('alert')).textContent).toContain('not valid');
    expect(screen.getByLabelText(/^Private key/)).toHaveProperty('value', 'a private key');

    desktop.answer({ 'inventory:save-key': () => ({ id: 'k1' }) });
    await user.click(add);

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledExactlyOnceWith('k1');
    });
    for (const label of [/^Private key/, /^Passphrase/])
      expect(screen.getByLabelText(label)).toHaveProperty('value', '');
  });
});

describe('TouchIdSection', () => {
  it('can be turned on and off, and always shows what is really saved', async () => {
    let isEnabled = false;
    const desktop = installDesktop({
      'vault:touch-id-status': () => ({ isAvailable: true, isEnabled, isReady: isEnabled }),
      'vault:touch-id-enable': () => {
        throw new RequestError('TOUCH_ID_REFUSED', 'internal text');
      },
      'vault:touch-id-disable': () => {
        isEnabled = false;
        return null;
      },
    });
    const { user } = show(<TouchIdSection />);
    const choice = await screen.findByRole('checkbox', { name: /Unlock with Touch ID/ });

    await user.click(choice);
    expect((await screen.findByRole('alert')).textContent).toBe('Touch ID was cancelled.');
    expect(choice).toHaveProperty('checked', false);

    desktop.answer({
      'vault:touch-id-enable': () => {
        isEnabled = true;
        return null;
      },
    });
    await user.click(choice);
    await waitFor(() => {
      expect(choice).toHaveProperty('checked', true);
    });
    await user.click(choice);
    await waitFor(() => {
      expect(choice).toHaveProperty('checked', false);
    });
  });

  it('says so when this computer has none', async () => {
    installDesktop({ 'vault:touch-id-status': () => ({ isAvailable: false, isEnabled: false, isReady: false }) });
    show(<TouchIdSection />);

    expect(await screen.findByText(/This computer has no Touch ID/)).toBeDefined();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
