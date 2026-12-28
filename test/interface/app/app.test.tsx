import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { App } from '@renderer/app/app.js';
import { installDesktop, type FakeDesktop } from '../support/fake-desktop.js';
import { INVENTORY } from '../support/samples.js';
import { show } from '../support/show.js';

vi.mock('@xterm/xterm', () => import('../support/fake-terminal.js'));
vi.mock('@xterm/addon-fit', () => import('../support/fake-terminal.js'));

const PASSWORD = 'four random words here';

/** An app that remembers whether it is locked, like the real one. */
function installApp(startsWithVault = true): FakeDesktop {
  let isUnlocked = false;
  let exists = startsWithVault;
  const desktop = installDesktop({
    'vault:status': () => ({ exists, unlocked: isUnlocked }),
    'vault:touch-id-status': () => ({ isAvailable: false, isEnabled: false, isReady: false }),
    'vault:create': () => {
      isUnlocked = true;
      exists = true;
      return { recoveryKey: 'AAAA-BBBB-CCCC' };
    },
    'vault:unlock': () => {
      isUnlocked = true;
      return null;
    },
    'vault:lock': () => {
      isUnlocked = false;
      desktop.emit('vault:locked', null);
      return null;
    },
    'inventory:read': () => INVENTORY,
    'terminal:open': () => null,
  });
  return desktop;
}

async function unlock(user: ReturnType<typeof show>['user']): Promise<void> {
  await user.type(await screen.findByLabelText('Master password'), `${PASSWORD}{Enter}`);
}

describe('App', () => {
  it('shows the recovery key of a new vault before anything else', async () => {
    installApp(false);
    const { user } = show(<App />);

    await user.type(await screen.findByLabelText(/New master password/), PASSWORD);
    await user.type(screen.getByLabelText(/Repeat password/), `${PASSWORD}{Enter}`);
    expect(await screen.findByText('Your recovery key')).toBeDefined();
    expect(document.querySelector('.workspace-holder')).toHaveProperty('hidden', true);

    await user.type(screen.getByLabelText(/last two groups/), 'BBBB-CCCC{Enter}');
    expect(document.querySelector('.workspace-holder')).toHaveProperty('hidden', false);
  });

  it('hides everything when it locks, also an open form with its password', async () => {
    const desktop = installApp();
    const { user } = show(<App />);
    await unlock(user);
    await user.click(await screen.findByRole('button', { name: 'Edit web-1' }));
    await user.type(
      within(screen.getByRole('dialog')).getByLabelText(/^Password/, { selector: 'input:not([type=radio])' }),
      'typed-secret',
    );

    await user.keyboard('{Control>}{Shift>}l{/Shift}{/Control}');

    expect(await screen.findByLabelText('Master password')).toBeDefined();
    expect(desktop.requestsTo('vault:lock')).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('.workspace-holder')?.hasAttribute('inert')).toBe(true);
    expect(document.body.innerHTML).not.toContain('typed-secret');

    await unlock(user);
    const form = within(await screen.findByRole('dialog'));
    expect(form.getByLabelText('Name')).toHaveProperty('value', 'web-1');
    expect(form.getByLabelText(/^Password/, { selector: 'input:not([type=radio])' })).toHaveProperty('value', '');
  });

  it('asks about a new server, and connects once it is trusted', async () => {
    const desktop = installApp();
    const answers = [
      { status: 'untrusted', reason: 'unknown', fingerprint: 'SHA256:first' } as const,
      { status: 'connected', sessionId: 's1' } as const,
    ];
    desktop.answer({
      'session:connect': () => answers.shift() ?? { status: 'connected', sessionId: 'more' },
      'session:trust': () => null,
    });
    const { user } = show(<App />);
    await unlock(user);

    await user.click(await screen.findByRole('button', { name: /^web-1/ }));
    expect((await screen.findByRole('dialog', { name: 'New server' })).textContent).toContain('SHA256:first');
    expect(desktop.requestsTo('session:trust')).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Trust and connect' }));

    expect(await screen.findByRole('tab', { name: 'web-1' })).toBeDefined();
    expect(desktop.requestsTo('session:trust')).toEqual([
      { hostId: INVENTORY.hosts[0]?.id, fingerprint: 'SHA256:first' },
    ]);
  });

  it('leaves a server whose key changed alone when the user cancels', async () => {
    const desktop = installApp();
    desktop.answer({ 'session:connect': () => ({ status: 'untrusted', reason: 'changed', fingerprint: 'SHA256:x' }) });
    const { user } = show(<App />);
    await unlock(user);

    await user.click(await screen.findByRole('button', { name: /^web-1/ }));
    const question = within(await screen.findByRole('dialog', { name: 'The server key has changed' }));
    expect(question.getByRole('alert').textContent).toContain('impersonating');
    await user.click(question.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(desktop.requestsTo('session:trust')).toEqual([]);
  });

  it('never puts a new host in the place of one that is being edited', async () => {
    installApp();
    const { user } = show(<App />);
    await unlock(user);
    await user.click(await screen.findByRole('button', { name: 'Edit web-1' }));

    await user.keyboard('{Control>}{Shift>}n{/Shift}{/Control}');

    expect(screen.getByRole('dialog', { name: 'Edit host' })).toBeDefined();
    expect(screen.queryByRole('dialog', { name: 'New host' })).toBeNull();
  });

  it('starts typing in the first field, and Escape closes only the window on top', async () => {
    installApp();
    const { user } = show(<App />);
    await unlock(user);
    await user.click(await screen.findByRole('button', { name: 'Host' }));
    await user.keyboard('web 9');
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'web 9');

    await user.click(screen.getByRole('button', { name: 'New group' }));
    fireEvent(screen.getByRole('dialog', { name: 'New group' }), new Event('cancel', { cancelable: true }));

    expect(screen.queryByRole('dialog', { name: 'New group' })).toBeNull();
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'web 9');
  });

  it('says that a server could not be reached, also when another one was opened meanwhile', async () => {
    const desktop = installApp();
    const slow = Promise.withResolvers<never>();
    let attempts = 0;
    desktop.answer({
      'session:connect': () => {
        attempts += 1;
        return attempts === 1 ? slow.promise : { status: 'connected', sessionId: 's2' };
      },
    });
    const { user } = show(<App />);
    await unlock(user);
    await user.click(await screen.findByRole('button', { name: /^web-1/ }));
    await user.click(screen.getByRole('button', { name: /^web-2/ }));
    await screen.findByRole('tab', { name: 'web-2' });

    slow.reject(new RequestError('UNREACHABLE', 'internal text'));

    expect((await screen.findByRole('alert')).textContent).toContain('Could not connect to web-1');
  });

  it('covers a recovery key when it locks, and shows it again afterwards', async () => {
    const desktop = installApp(false);
    const { user } = show(<App />);
    await user.type(await screen.findByLabelText(/New master password/), PASSWORD);
    await user.type(screen.getByLabelText(/Repeat password/), `${PASSWORD}{Enter}`);
    await screen.findByText('AAAA');

    await window.desktop.request('vault:lock', null);
    expect(desktop.requestsTo('vault:lock')).toHaveLength(1);
    await screen.findByLabelText('Master password');
    expect(screen.queryByText('AAAA')).toBeNull();

    await unlock(user);
    expect(await screen.findByText('AAAA')).toBeDefined();
  });
});
