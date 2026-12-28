import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { ShareSection } from '@renderer/share/share-section.js';
import { ImportDialog } from '@renderer/import/import-dialog.js';
import type { ImportHost, ImportPreview } from '@shared/ipc-contract.js';
import { installDesktop } from '../support/fake-desktop.js';
import { INVENTORY } from '../support/samples.js';
import { show } from '../support/show.js';

function host(label: string, changes: Partial<ImportHost> = {}): ImportHost {
  return {
    id: label,
    label,
    hostname: `${label}.example.com`,
    port: 22,
    username: 'deploy',
    group: 'Shop',
    authentication: 'password',
    keyId: '',
    status: 'new',
    note: '',
    ...changes,
  };
}

const PREVIEW: ImportPreview = {
  hosts: [host('web-1'), host('nameless', { username: '' }), host('old', { status: 'present', note: 'Already here' })],
  keys: [],
};
const REPORT = { hosts: 2, keys: 0, groups: 1 };

describe('ImportDialog', () => {
  it('imports only what is chosen, and a host without a username once it has one', async () => {
    const desktop = installDesktop({ 'import:apply': () => REPORT });
    const onImported = vi.fn();
    const { user } = show(<ImportDialog preview={PREVIEW} onImported={onImported} onClose={vi.fn()} />);
    expect(screen.getByText('1 host, 0 keys and 1 group selected')).toBeDefined();

    await user.type(screen.getByLabelText(/Username for hosts that have none/), 'root');
    expect(screen.getByText('2 hosts, 0 keys and 1 group selected')).toBeDefined();
    await user.click(screen.getByRole('button', { name: 'Import' }));

    await waitFor(() => {
      expect(onImported).toHaveBeenCalledExactlyOnceWith(REPORT);
    });
    expect(desktop.requestsTo('import:apply')).toEqual([
      { hostIds: ['web-1', 'nameless'], keyIds: [], groups: ['Shop'], defaultUsername: 'root' },
    ]);
  });

  it('brings the keys that the hosts need, and lets a group be left out', async () => {
    const key = { type: 'ssh-ed25519', hostCount: 1, status: 'new', note: '' } as const;
    const preview: ImportPreview = {
      hosts: [host('web-1', { authentication: 'key', keyId: 'needed' }), host('db', { group: 'Data' })],
      keys: [
        { ...key, id: 'needed', label: 'ops' },
        { ...key, id: 'spare', label: 'spare', hostCount: 0 },
      ],
    };
    const desktop = installDesktop({ 'import:apply': () => REPORT });
    const { user } = show(<ImportDialog preview={preview} onImported={vi.fn()} onClose={vi.fn()} />);

    await user.click(screen.getByRole('tab', { name: /Keys/ }));
    expect(screen.getByRole('checkbox', { name: /ops/ })).toMatchObject({ checked: true, disabled: true });
    expect(screen.getByText('Needed by a host you selected')).toBeDefined();
    const spare = screen.getByRole<HTMLInputElement>('checkbox', { name: /spare/ });
    if (spare.checked) await user.click(spare);
    await user.click(screen.getByRole('tab', { name: /Groups/ }));
    await user.click(screen.getByRole('checkbox', { name: /Data/ }));
    await user.click(screen.getByRole('button', { name: 'Import' }));

    expect(desktop.requestsTo('import:apply')).toMatchObject([
      { hostIds: ['web-1', 'db'], keyIds: ['needed'], groups: ['Shop'] },
    ]);
  });
});

describe('ShareSection', () => {
  it('sends no passwords unless asked to, and needs a long password for the file', async () => {
    const desktop = installDesktop({ 'inventory:read': () => INVENTORY, 'share:save': () => ({ isSaved: true }) });
    const { user } = show(<ShareSection />);
    const save = screen.getByRole('button', { name: 'Save file' });
    await user.click(await screen.findByRole('checkbox', { name: /^db/ }));

    await user.type(screen.getByLabelText(/^Password for this file/), 'short{Enter}');
    expect(save).toHaveProperty('disabled', true);
    await user.type(screen.getByLabelText(/^Password for this file/), ' but longer now');
    await user.click(save);

    expect(await screen.findByText(/You can now send the file/)).toBeDefined();
    const chosen = INVENTORY.hosts.find(({ label }) => label === 'db')?.id;
    expect(desktop.requestsTo('share:save')).toEqual([
      { hostIds: [chosen], includesSecrets: false, password: 'short but longer now' },
    ]);
    expect(screen.getByLabelText(/^Password for this file/)).toHaveProperty('value', '');
  });

  it('shows what a file of a colleague holds before anything is added', async () => {
    const desktop = installDesktop({
      'inventory:read': () => INVENTORY,
      'share:choose': () => ({ name: 'team.sshshare' }),
      'share:open': () => {
        throw new RequestError('SHARE_WRONG_PASSWORD', 'internal text');
      },
      'import:cancel': () => null,
    });
    const { user } = show(<ShareSection />);

    await user.click(screen.getByRole('button', { name: 'Choose file' }));
    await user.type(await screen.findByLabelText('Password of the file'), 'guess{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong password for this file.');

    desktop.answer({ 'share:open': () => PREVIEW });
    await user.click(screen.getByRole('button', { name: 'Open' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Choose what to import' }));
    await user.click(dialog.getByRole('button', { name: 'Cancel' }));

    expect(desktop.requestsTo('import:apply')).toEqual([]);
    expect(desktop.requestsTo('import:cancel')).toHaveLength(1);
  });
});
