import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { DatabaseLoginForm } from '@renderer/database/database-login-form.js';
import { ActiveContext } from '@renderer/ui/active-context.js';
import { installDesktop } from '../support/fake-desktop.js';
import { show } from '../support/show.js';

const NEW = { sessionId: 's1', login: null, logins: [], suggestedEngine: 'mysql', onCancel: null } as const;

describe('DatabaseLoginForm', () => {
  it('forgets a typed password when the app locks, and hides the field again', async () => {
    const desktop = installDesktop();
    const form = <DatabaseLoginForm {...NEW} onDone={vi.fn()} />;
    const { user, showAgain } = show(<ActiveContext value>{form}</ActiveContext>);
    await user.type(screen.getByLabelText(/^Username/), 'reader');
    await user.type(screen.getByLabelText('Password'), 'db-secret');
    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password')).toHaveProperty('type', 'text');

    desktop.emit('vault:locked', null);
    showAgain(<ActiveContext value={false}>{form}</ActiveContext>);

    expect(screen.getByLabelText('Password')).toMatchObject({ value: '', type: 'password' });
    expect(screen.getByLabelText(/^Username/)).toHaveProperty('value', 'reader');
  });

  it('changes the usual port with the kind of database, but not one typed by hand', async () => {
    installDesktop();
    const { user } = show(<DatabaseLoginForm {...NEW} onDone={vi.fn()} />);
    const port = screen.getByLabelText('Port');
    expect(port).toHaveProperty('value', '3306');
    expect(screen.queryByLabelText(/^Database/)).toBeNull();

    await user.click(screen.getByRole('button', { name: 'PostgreSQL' }));
    expect(port).toHaveProperty('value', '5432');
    await user.type(screen.getByLabelText(/^Database/), 'shop');

    await user.clear(port);
    await user.type(port, '6000');
    await user.click(screen.getByRole('button', { name: 'MongoDB' }));
    expect(port).toHaveProperty('value', '6000');
    expect(screen.getByLabelText(/^Authentication database/)).toHaveProperty('value', '');
  });

  it('shows why the login failed and stays open, then goes on once it works', async () => {
    const desktop = installDesktop({
      'database:save-login': () => {
        throw new RequestError('DATABASE_LOGIN_FAILED', 'internal text');
      },
    });
    const onDone = vi.fn();
    const { user } = show(<DatabaseLoginForm {...NEW} onDone={onDone} />);

    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText('Enter a username')).toBeDefined();
    await user.type(screen.getByLabelText(/^Username/), 'reader{Enter}');
    expect((await screen.findByRole('alert')).textContent).toContain('rejected this username or password');
    expect(onDone).not.toHaveBeenCalled();

    desktop.answer({ 'database:save-login': () => ({ id: 'l1' }) });
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => {
      expect(onDone).toHaveBeenCalledWith('l1');
    });
  });
});
