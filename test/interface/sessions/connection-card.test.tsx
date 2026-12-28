import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { TransferStatus } from '@renderer/files/transfer-status.js';
import { ConnectionCard } from '@renderer/sessions/connection-card.js';
import { installDesktop } from '../support/fake-desktop.js';
import { sampleHost } from '../support/samples.js';
import { show } from '../support/show.js';

describe('ConnectionCard', () => {
  it('says at which step a login failed, and copies the log', async () => {
    const desktop = installDesktop({ 'session:copy-log': () => null });
    const onRetry = vi.fn();
    const { user } = show(
      <ConnectionCard
        host={sampleHost('web-1')}
        steps={[
          { status: 'done', text: 'Connected to 192.0.2.1:22', at: 1000 },
          { status: 'failed', text: 'The server refused the key “ops”', at: 2000 },
        ]}
        error={new RequestError('AUTHENTICATION_FAILED', 'internal text')}
        onRetry={onRetry}
        onEdit={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('alert').textContent).toBe('The server refused the key “ops”');

    await user.click(screen.getByRole('button', { name: 'Copy log' }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeDefined();
    const [log] = desktop.requestsTo('session:copy-log');
    expect(log?.text).toContain('Connected to 192.0.2.1:22');
    expect(log?.text).toContain('The server refused the key “ops”');

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe('TransferStatus', () => {
  it('follows only its own copy, and stops it once', async () => {
    const desktop = installDesktop({ 'files:stop': () => null });
    const { user } = show(<TransferStatus sessionId="s1" />);
    expect(screen.getByText('Preparing…')).toBeDefined();

    const progress = { name: 'a.zip', index: 2, count: 3, transferred: 512, total: 1024 };
    desktop.emit('transfer:progress', { sessionId: 'other', ...progress });
    expect(screen.getByText('Preparing…')).toBeDefined();
    desktop.emit('transfer:progress', { sessionId: 's1', ...progress });
    expect(screen.getByText(/File 2 of 3 · 512 B of 1 KB/)).toBeDefined();
    expect(screen.getByText('50%')).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.getByRole('button', { name: 'Stopping…' })).toHaveProperty('disabled', true);
    expect(desktop.requestsTo('files:stop')).toEqual([{ sessionId: 's1' }]);
  });
});
