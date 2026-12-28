import { act, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { EditorPanel } from '@renderer/editor/editor-panel.js';
import { useEditorStore } from '@renderer/editor/editor-store.js';
import { SessionHeader } from '@renderer/sessions/session-header.js';
import { useSessionStore } from '@renderer/sessions/session-store.js';
import { installDesktop } from '../support/fake-desktop.js';
import { sampleHost } from '../support/samples.js';
import { show } from '../support/show.js';

// The real one is tried in the whole app: it needs a real browser.
vi.mock('@renderer/editor/file-editor.js', () => ({
  FileEditor: ({ path }: { path: string }) => <textarea aria-label={path} />,
}));

const PANEL = <EditorPanel tabId="s1" connectionId="s1" isVisible isActive />;
const openPaths = (): string[] => useEditorStore.getState().files.map(({ path }) => path);

describe('EditorPanel', () => {
  it('asks before it throws away changes, and only then', async () => {
    const { open, markChanged } = useEditorStore.getState();
    open('s1', '/etc/hosts');
    open('s1', '/etc/motd');
    markChanged('s1', '/etc/hosts', true);
    const { user } = show(PANEL);
    await screen.findByLabelText('/etc/hosts');

    await user.click(screen.getByRole('button', { name: 'Close motd' }));
    expect(openPaths()).toEqual(['/etc/hosts']);

    await user.click(screen.getByRole('button', { name: 'Close hosts' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(openPaths()).toEqual(['/etc/hosts']);

    await user.click(screen.getByRole('button', { name: 'Close hosts' }));
    await user.click(screen.getByRole('button', { name: 'Close without saving' }));
    expect(openPaths()).toEqual([]);
  });

  it('keeps every open file, so nothing typed is lost by looking at another one', async () => {
    const { open } = useEditorStore.getState();
    open('s1', '/a');
    open('s1', '/b');
    const { user } = show(PANEL);
    await user.type(await screen.findByLabelText('/b'), 'typed');

    await user.click(screen.getByRole('tab', { name: 'a' }));
    await user.click(screen.getByRole('tab', { name: 'b' }));

    expect(screen.getByLabelText('/b')).toHaveProperty('value', 'typed');
  });
});

describe('SessionHeader', () => {
  it('asks before closing a connection that still copies or has unsaved files', async () => {
    const desktop = installDesktop({ 'session:close': () => null });
    const { add, markCopying } = useSessionStore.getState();
    add('s1', sampleHost('web-1'));
    const [session] = useSessionStore.getState().sessions;
    if (!session) throw new Error('No session');
    markCopying('s1', true);
    const { user } = show(<SessionHeader active={session} />);

    await user.click(screen.getByRole('button', { name: 'Close web-1' }));
    expect(screen.getByRole('dialog').textContent).toContain('still being copied');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(desktop.requestsTo('session:close')).toEqual([]);

    act(() => {
      markCopying('s1', false);
      useEditorStore.getState().open('s1', '/a');
      useEditorStore.getState().markChanged('s1', '/a', true);
    });
    await user.click(screen.getByRole('button', { name: 'Close web-1' }));
    expect(screen.getByRole('dialog').textContent).toContain('not saved on the server');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(desktop.requestsTo('session:close')).toEqual([]);

    act(() => {
      useEditorStore.getState().markChanged('s1', '/a', false);
    });
    await user.click(screen.getByRole('button', { name: 'Close web-1' }));
    await waitFor(() => {
      expect(desktop.requestsTo('session:close')).toEqual([{ sessionId: 's1' }]);
    });
    expect(useSessionStore.getState().sessions).toEqual([]);
  });
});
