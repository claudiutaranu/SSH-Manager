import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { HostForm } from '@renderer/hosts/host-form.js';
import { installDesktop } from '../support/fake-desktop.js';
import { GROUP_ID, INVENTORY, sampleHost } from '../support/samples.js';
import { show } from '../support/show.js';

const NEW_GROUP_ID = '5b1f7a52-1f0e-4a0c-8a43-6a3e0d8f2c77';
const HOST = sampleHost('web-1');

describe('HostForm', () => {
  it('sends a new host only when it is complete', async () => {
    const desktop = installDesktop({ 'inventory:save-host': () => null });
    const onClose = vi.fn();
    const { user } = show(<HostForm host={null} groupId={GROUP_ID} inventory={INVENTORY} onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter a name')).toBeDefined();
    expect(desktop.requestsTo('inventory:save-host')).toEqual([]);

    await user.type(screen.getByLabelText(/^Name/), 'new');
    await user.type(screen.getByLabelText(/^Address/), '192.0.2.9');
    await user.clear(screen.getByLabelText(/^Username/));
    await user.type(screen.getByLabelText(/^Username/), 'deploy');
    await user.type(screen.getByLabelText(/^Password/, { selector: 'input:not([type=radio])' }), 'secret{Enter}');

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledOnce();
    });
    expect(desktop.requestsTo('inventory:save-host')).toMatchObject([
      {
        id: null,
        label: 'new',
        hostname: '192.0.2.9',
        port: 22,
        username: 'deploy',
        password: 'secret',
        groupId: GROUP_ID,
      },
    ]);
  });

  it('keeps the saved password out of the page until the user asks for it', async () => {
    const desktop = installDesktop({ 'inventory:reveal-password': () => ({ password: 'saved-secret' }) });
    const { user } = show(<HostForm host={HOST} groupId="" inventory={INVENTORY} onClose={vi.fn()} />);
    const field = screen.getByLabelText(/^Password/, { selector: 'input:not([type=radio])' });
    expect(field).toHaveProperty('value', '');
    expect(field).toHaveProperty('type', 'password');

    await user.click(screen.getByRole('button', { name: 'Show password' }));

    await waitFor(() => {
      expect(field).toHaveProperty('value', 'saved-secret');
    });
    expect(field).toHaveProperty('type', 'text');
    expect(desktop.requestsTo('inventory:reveal-password')).toEqual([{ id: HOST.id }]);
  });

  it('stays hidden when the user refuses in the system window', async () => {
    installDesktop({ 'inventory:reveal-password': () => null });
    const { user } = show(<HostForm host={HOST} groupId="" inventory={INVENTORY} onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'Show password' }));

    expect(await screen.findByRole('button', { name: 'Show password' })).toBeDefined();
    expect(screen.getByLabelText(/^Password/, { selector: 'input:not([type=radio])' })).toHaveProperty(
      'type',
      'password',
    );
  });

  it('keeps the form open with the reason when saving fails', async () => {
    installDesktop({
      'inventory:save-host': () => {
        throw new RequestError('PASSWORD_REQUIRED', 'internal text');
      },
    });
    const onClose = vi.fn();
    const { user } = show(<HostForm host={HOST} groupId="" inventory={INVENTORY} onClose={onClose} />);

    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect((await screen.findByRole('alert')).textContent).toBe('Enter the password again for this address.');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('chooses a group that was just made, and allows a slash in its name', async () => {
    const desktop = installDesktop({
      'inventory:create-group': () => ({ id: NEW_GROUP_ID }),
      'inventory:save-host': () => null,
    });
    const groups = [...INVENTORY.groups, { id: NEW_GROUP_ID, label: 'Client / test' }];
    const { user } = show(<HostForm host={HOST} groupId="" inventory={{ ...INVENTORY, groups }} onClose={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: /group/i }));
    const prompt = within(await screen.findByRole('dialog', { name: 'New group' }));
    await user.type(prompt.getByLabelText('Name'), 'Client / test{Enter}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'New group' })).toBeNull();
    });
    expect(desktop.requestsTo('inventory:create-group')).toEqual([{ label: 'Client / test' }]);

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(desktop.requestsTo('inventory:save-host')).toMatchObject([{ groupId: NEW_GROUP_ID }]);
    });
  });
});
