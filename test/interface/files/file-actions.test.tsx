import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { FileBrowser } from '@renderer/files/file-browser.js';
import type { DesktopApi, FileEntry } from '@shared/ipc-contract.js';
import { installDesktop, type FakeDesktop } from '../support/fake-desktop.js';
import { show } from '../support/show.js';

const FILE: FileEntry = {
  name: 'app.conf',
  type: 'file',
  resolvedType: 'file',
  size: 1,
  modifiedAt: 0,
  permissions: 0o644,
};
const ENTRIES: FileEntry[] = [
  FILE,
  { ...FILE, name: 'www', type: 'directory', resolvedType: 'directory' },
  { ...FILE, name: 'current', type: 'link', resolvedType: 'directory' },
  { ...FILE, name: '.env' },
];

type Shown = ReturnType<typeof show> & { desktop: FakeDesktop; onEdit: ReturnType<typeof vi.fn> };

async function showFiles(hasComputerPane = false): Promise<Shown> {
  const desktop = installDesktop({
    'files:list': ({ path }) => ({ path: path ?? '/srv/site', entries: ENTRIES }),
    'files:list-local': () => ({ path: '/Users/me', entries: ENTRIES }),
  });
  const onEdit = vi.fn();
  const shown = show(
    <FileBrowser
      sessionId="s1"
      title="web-1"
      isVisible
      hasComputerPane={hasComputerPane}
      onEdit={onEdit}
      onCopying={vi.fn()}
    />,
  );
  await server().findByText('app.conf');
  return { ...shown, desktop, onEdit };
}
const pane = (): HTMLElement => screen.getByRole('region', { name: 'web-1' });
const server = () => within(pane());

describe('the buttons of a file on the server', () => {
  it('rename it in its own folder', async () => {
    const { desktop, user } = await showFiles();
    desktop.answer({ 'files:rename': () => null });

    await user.click(screen.getByRole('button', { name: 'Rename app.conf' }));
    const prompt = within(screen.getByRole('dialog', { name: 'Rename' }));
    expect(prompt.getByRole('textbox')).toHaveProperty('value', 'app.conf');
    await user.clear(prompt.getByRole('textbox'));
    await user.type(prompt.getByRole('textbox'), 'app.old{Enter}');

    expect(desktop.requestsTo('files:rename')).toEqual([
      { sessionId: 's1', from: '/srv/site/app.conf', to: '/srv/site/app.old' },
    ]);
    await waitFor(() => {
      expect(desktop.requestsTo('files:list')).toHaveLength(2);
    });
  });

  it('delete exactly this one, and a link as a link even when it leads to a folder', async () => {
    const { desktop, user } = await showFiles();
    desktop.answer({ 'files:delete': () => null });

    await user.click(screen.getByRole('button', { name: 'Delete www' }));
    await user.click(screen.getByRole('button', { name: 'Delete current' }));

    await waitFor(() => {
      expect(desktop.requestsTo('files:delete')).toEqual([
        { sessionId: 's1', path: '/srv/site/www', type: 'directory' },
        { sessionId: 's1', path: '/srv/site/current', type: 'link' },
      ]);
    });
  });

  it('download and edit files, but not folders', async () => {
    const { desktop, user, onEdit } = await showFiles();
    desktop.answer({ 'files:download': () => null });
    expect(screen.queryByRole('button', { name: 'Download www' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit www' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Edit app.conf' }));
    await user.click(screen.getByRole('button', { name: 'Download app.conf' }));

    expect(onEdit).toHaveBeenCalledExactlyOnceWith('/srv/site/app.conf');
    expect(desktop.requestsTo('files:download')).toEqual([{ sessionId: 's1', path: '/srv/site/app.conf' }]);
  });
});

describe('bringing files to the server', () => {
  it('uploads into the folder that is open, by button or from another app', async () => {
    const { desktop, user } = await showFiles();
    desktop.answer({ 'files:upload': () => ({ leftOut: 0 }) });
    const uploadDropped = vi.fn<DesktopApi['uploadDropped']>().mockResolvedValue({ ok: true, value: { leftOut: 1 } });
    window.desktop = { ...window.desktop, uploadDropped };

    await user.click(screen.getByRole('button', { name: 'Upload' }));
    expect(desktop.requestsTo('files:upload')).toEqual([{ sessionId: 's1', directory: '/srv/site' }]);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Upload' })).toHaveProperty('disabled', false);
    });

    const file = new File(['x'], 'photo.png');
    const dataTransfer = { types: ['Files'], files: [file] };
    fireEvent.dragOver(pane(), { dataTransfer });
    expect(pane().className).toContain('drop-target');
    fireEvent.dragLeave(pane());
    expect(pane().className).not.toContain('drop-target');
    fireEvent.drop(pane(), { dataTransfer });

    expect(await screen.findByText(/1 link was left out/)).toBeDefined();
    expect(uploadDropped).toHaveBeenCalledExactlyOnceWith({ sessionId: 's1', directory: '/srv/site' }, [file]);
    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/1 link was left out/)).toBeNull();
  });

  it('takes nothing that is dragged within the same side, or that is no file', async () => {
    const { desktop } = await showFiles(true);

    for (const type of ['application/x-ssh-manager-files-server', 'text/plain']) {
      const dataTransfer = { types: [type], files: [] };
      fireEvent.dragOver(pane(), { dataTransfer });
      expect(pane().className).not.toContain('drop-target');
      fireEvent.drop(pane(), { dataTransfer });
    }

    expect(desktop.requestsTo('files:send')).toEqual([]);
  });
});

describe('looking around', () => {
  it('goes back up by the path, and hides hidden files on request', async () => {
    const { desktop, user } = await showFiles();
    expect(server().getByText('.env')).toBeDefined();

    await user.click(server().getByRole('button', { name: 'Hide hidden files' }));
    expect(server().queryByText('.env')).toBeNull();

    await user.click(within(server().getByRole('list', { name: 'Path' })).getByRole('button', { name: 'srv' }));
    await waitFor(() => {
      expect(desktop.requestsTo('files:list').at(-1)).toEqual({ sessionId: 's1', path: '/srv' });
    });
  });
});
