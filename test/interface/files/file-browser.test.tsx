import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { FileBrowser } from '@renderer/files/file-browser.js';
import type { FileEntry } from '@shared/ipc-contract.js';
import { installDesktop, type FakeDesktop } from '../support/fake-desktop.js';
import { show } from '../support/show.js';

function entry(name: string, type: 'file' | 'directory' = 'file'): FileEntry {
  return { name, type, resolvedType: type, size: 1, modifiedAt: 0, permissions: 0o644 };
}

type Shown = ReturnType<typeof show> & {
  desktop: FakeDesktop;
  onEdit: ReturnType<typeof vi.fn>;
  onCopying: ReturnType<typeof vi.fn>;
};

async function showFiles(serverFiles: FileEntry[]): Promise<Shown> {
  const desktop = installDesktop({
    'files:list': ({ path }) => ({ path: path ?? '/srv', entries: serverFiles }),
    'files:list-local': ({ path }) => ({ path: path ?? '/Users/me', entries: [entry('report.pdf')] }),
  });
  const onEdit = vi.fn();
  const onCopying = vi.fn();
  const shown = show(
    <FileBrowser sessionId="s1" title="web-1" isVisible hasComputerPane onEdit={onEdit} onCopying={onCopying} />,
  );
  await screen.findByRole('region', { name: 'web-1' });
  await within(screen.getByRole('region', { name: 'web-1' })).findByText(serverFiles[0]?.name ?? '');
  return { ...shown, desktop, onEdit, onCopying };
}

const server = () => within(screen.getByRole('region', { name: 'web-1' }));
const computer = () => within(screen.getByRole('region', { name: 'This computer' }));

describe('FileBrowser', () => {
  it('draws only the rows that can be seen, however many files there are', async () => {
    const names = Array.from({ length: 5000 }, (_, index) => entry(`file-${String(index).padStart(4, '0')}`));
    await showFiles(names);

    expect(server().getByRole('table').getAttribute('aria-rowcount')).toBe('5000');
    expect(server().getAllByRole('row').length).toBeLessThan(60);
  });

  it('copies what is selected to the folder that is open, and refuses a second copy meanwhile', async () => {
    const { desktop, user, onCopying } = await showFiles([entry('www', 'directory')]);
    const copied = Promise.withResolvers<{ leftOut: number }>();
    desktop.answer({ 'files:send': () => copied.promise });

    await user.click(await computer().findByText('report.pdf'));
    await user.click(screen.getByRole('button', { name: 'Copy to server' }));

    expect(desktop.requestsTo('files:send')).toEqual([
      { sessionId: 's1', localPaths: ['/Users/me/report.pdf'], directory: '/srv' },
    ]);
    expect(onCopying.mock.lastCall).toEqual([true]);
    await user.click(server().getByText('www'));
    expect(screen.getByRole('button', { name: 'Copy to server' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Copy to computer' })).toHaveProperty('disabled', true);

    // Dropping does not go through the buttons.
    fireEvent.drop(screen.getByRole('region', { name: 'web-1' }), {
      dataTransfer: { types: ['application/x-ssh-manager-files-computer'], files: [] },
    });
    expect(desktop.requestsTo('files:send')).toHaveLength(1);

    copied.resolve({ leftOut: 2 });
    await waitFor(() => {
      expect(onCopying.mock.lastCall).toEqual([false]);
    });
    expect(await screen.findByText(/2 links or special files were left out/)).toBeDefined();
    // Both sides are read again, so the copy shows up.
    await waitFor(() => {
      expect(desktop.requestsTo('files:list')).toHaveLength(2);
    });
  });

  it('does not copy a selected file that the filter hides', async () => {
    const { desktop, user } = await showFiles([entry('a.txt'), entry('b.txt')]);
    desktop.answer({ 'files:receive': () => ({ leftOut: 0 }) });
    await user.click(server().getByText('a.txt'));
    await user.keyboard('{Control>}');
    await user.click(server().getByText('b.txt'));
    await user.keyboard('{/Control}');

    await user.type(server().getByLabelText('Filter web-1'), 'b');
    await user.click(screen.getByRole('button', { name: 'Copy to computer' }));

    expect(desktop.requestsTo('files:receive')).toMatchObject([{ remotePaths: ['/srv/b.txt'] }]);
  });

  it('opens a folder with a double click, and a file in the editor', async () => {
    const { desktop, user, onEdit } = await showFiles([entry('www', 'directory'), entry('nginx.conf')]);

    await user.dblClick(server().getByText('nginx.conf'));
    expect(onEdit).toHaveBeenCalledExactlyOnceWith('/srv/nginx.conf');

    await user.dblClick(server().getByText('www'));
    await waitFor(() => {
      expect(desktop.requestsTo('files:list').at(-1)).toEqual({ sessionId: 's1', path: '/srv/www' });
    });
  });

  it('refuses a name that would be a path, and says why the server refused', async () => {
    const { desktop, user } = await showFiles([entry('a.txt')]);
    desktop.answer({
      'files:create-directory': () => {
        throw new RequestError('SFTP_FAILED', 'Could not create /srv/new: Permission denied');
      },
    });

    await user.click(server().getByRole('button', { name: 'New folder' }));
    const prompt = within(screen.getByRole('dialog', { name: 'New folder' }));
    await user.type(prompt.getByRole('textbox'), '../new{Enter}');
    expect(prompt.getByText('The name cannot contain “/”.')).toBeDefined();
    expect(desktop.requestsTo('files:create-directory')).toEqual([]);

    await user.clear(prompt.getByRole('textbox'));
    await user.type(prompt.getByRole('textbox'), 'new{Enter}');
    expect((await screen.findByRole('alert')).textContent).toBe('Could not create /srv/new: Permission denied');
  });

  it('sends nothing anywhere while the folder on the server is not known', async () => {
    const desktop = installDesktop({
      'files:list': () => Promise.withResolvers<never>().promise,
      'files:list-local': () => ({ path: '/Users/me', entries: [entry('report.pdf')] }),
    });
    const { user } = show(
      <FileBrowser sessionId="s1" title="web-1" isVisible hasComputerPane onEdit={vi.fn()} onCopying={vi.fn()} />,
    );
    expect(server().getByText('Opening…')).toBeDefined();
    await user.click(await computer().findByText('report.pdf'));

    expect(screen.getByRole('button', { name: 'Copy to server' })).toHaveProperty('disabled', true);
    expect(server().getByRole('button', { name: 'New folder' })).toHaveProperty('disabled', true);
    fireEvent.drop(screen.getByRole('region', { name: 'web-1' }), {
      dataTransfer: { types: ['application/x-ssh-manager-files-computer'], files: [] },
    });
    expect(desktop.requestsTo('files:send')).toEqual([]);
  });

  it('shows the latest problem, not an older one', async () => {
    const { desktop, user } = await showFiles([entry('a.txt')]);
    const refuse = (message: string) => () => {
      throw new RequestError('SFTP_FAILED', message);
    };
    desktop.answer({ 'files:receive': refuse('first'), 'files:delete': refuse('second') });
    await user.click(server().getByText('a.txt'));
    await user.click(screen.getByRole('button', { name: 'Copy to computer' }));
    expect((await screen.findByRole('alert')).textContent).toBe('first');

    await user.click(screen.getByRole('button', { name: 'Delete a.txt' }));

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toBe('second');
    });
  });
});
