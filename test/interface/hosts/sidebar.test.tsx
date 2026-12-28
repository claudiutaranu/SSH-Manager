import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { HostSidebar } from '@renderer/hosts/host-sidebar.js';
import { useSessionStore } from '@renderer/sessions/session-store.js';
import { installDesktop } from '../support/fake-desktop.js';
import { GROUP_ID, INVENTORY } from '../support/samples.js';
import { show } from '../support/show.js';

type Shown = ReturnType<typeof show> & { onConnect: ReturnType<typeof vi.fn> };

function showSidebar(): Shown {
  const onConnect = vi.fn();
  const shown = show(
    <HostSidebar
      inventory={INVENTORY}
      connectingId={null}
      searchRef={createRef()}
      onConnect={onConnect}
      onEdit={vi.fn()}
      onAdd={vi.fn()}
      onOpenSettings={vi.fn()}
      onLock={vi.fn()}
    />,
  );
  return { ...shown, onConnect };
}

describe('HostSidebar', () => {
  it('searches in every group, and connects to the first result with Enter', async () => {
    installDesktop();
    const { user, onConnect } = showSidebar();
    expect(screen.queryByRole('button', { name: /^db/ })).toBeNull();

    await user.type(screen.getByLabelText('Search all hosts'), 'db');
    expect(screen.getByRole('button', { name: /^db/ })).toBeDefined();
    expect(screen.queryByRole('button', { name: /^web-1/ })).toBeNull();
    await user.keyboard('{Enter}');

    expect(onConnect).toHaveBeenCalledOnce();
    expect(onConnect.mock.lastCall?.[0]).toMatchObject({ label: 'db' });
  });

  it('says when nothing matches, and connects to nothing', async () => {
    installDesktop();
    const { user, onConnect } = showSidebar();

    await user.type(screen.getByLabelText('Search all hosts'), 'zzz{Enter}');

    expect(screen.getByText('No matching hosts.')).toBeDefined();
    expect(onConnect).not.toHaveBeenCalled();
  });

  it('marks the hosts that are connected, until the connection ends', async () => {
    installDesktop();
    showSidebar();
    const isOnline = (): boolean =>
      screen.getAllByRole('button', { name: /^web-1/ }).some(({ className }) => className === 'host online');
    const [host] = INVENTORY.hosts;
    if (!host) throw new Error('No host');

    act(() => {
      useSessionStore.getState().add('s1', host);
    });
    expect(isOnline()).toBe(true);
    act(() => {
      useSessionStore.getState().markDisconnected('s1', false);
    });
    await waitFor(() => {
      expect(isOnline()).toBe(false);
    });
  });

  it('moves a host that is dropped on a group, and nothing else that is dropped there', async () => {
    const desktop = installDesktop({ 'inventory:move-host': () => null });
    showSidebar();
    const [host] = INVENTORY.hosts;
    const target = screen.getByRole('button', { name: 'No group' });
    const carried = new Map<string, string>();
    const dataTransfer = {
      get types() {
        return [...carried.keys()];
      },
      setData: (type: string, data: string) => carried.set(type, data),
      getData: (type: string) => carried.get(type) ?? '',
    };

    fireEvent.drop(target, { dataTransfer: { types: ['Files'], getData: () => 'other' } });
    expect(desktop.requestsTo('inventory:move-host')).toEqual([]);

    const row = screen.getByRole('button', { name: /^web-1/ }).closest('li');
    if (!row) throw new Error('No row');
    fireEvent.dragStart(row, { dataTransfer });
    fireEvent.dragOver(target, { dataTransfer });
    expect(target.className).toBe('drop-target');
    fireEvent.drop(target, { dataTransfer });

    await waitFor(() => {
      expect(desktop.requestsTo('inventory:move-host')).toEqual([{ hostId: host?.id, groupId: '' }]);
    });
    expect(target.className).toBe('');
  });

  it('creates, renames and deletes groups, and remembers the one that was open', async () => {
    const desktop = installDesktop({
      'inventory:create-group': () => ({ id: 'g2' }),
      'inventory:rename-group': () => null,
      'inventory:delete-group': () => {
        throw new RequestError('CONFLICT', 'internal text');
      },
    });
    const { user } = showSidebar();

    await user.click(screen.getByRole('button', { name: 'Group' }));
    await user.type(within(screen.getByRole('dialog', { name: 'New group' })).getByRole('textbox'), 'Staging{Enter}');
    await waitFor(() => {
      expect(desktop.requestsTo('inventory:create-group')).toEqual([{ label: 'Staging' }]);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    // The sample inventory never learns about the new group, so go to a known one.
    await user.click(screen.getByRole('button', { name: 'Production' }));
    await user.click(screen.getByRole('button', { name: 'Rename group Production' }));
    await user.type(within(screen.getByRole('dialog', { name: 'Rename group' })).getByRole('textbox'), ' 2{Enter}');
    expect(desktop.requestsTo('inventory:rename-group')).toEqual([{ id: GROUP_ID, label: 'Production 2' }]);

    await user.click(screen.getByRole('button', { name: 'Delete group Production' }));
    expect((await screen.findByRole('alert')).textContent).toContain('changed elsewhere');

    await user.click(screen.getByRole('button', { name: 'No group' }));
    expect(screen.getByRole('button', { name: /^db/ })).toBeDefined();
  });
});
