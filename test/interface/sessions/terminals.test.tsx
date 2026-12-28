import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BroadcastBar } from '@renderer/sessions/broadcast-bar.js';
import { useSessionStore } from '@renderer/sessions/session-store.js';
import { TerminalView } from '@renderer/sessions/terminal-view.js';
import { installDesktop } from '../support/fake-desktop.js';
import { Terminal } from '../support/fake-terminal.js';
import { sampleHost } from '../support/samples.js';
import { show } from '../support/show.js';

vi.mock('@xterm/xterm', () => import('../support/fake-terminal.js'));
vi.mock('@xterm/addon-fit', () => import('../support/fake-terminal.js'));

const ONLINE = { isOnline: true, hasReturned: false, isVisible: true, isActive: true };
const ANSWERS = { 'terminal:open': () => null, 'terminal:write': () => null, 'terminal:acknowledge': () => null };

function lastTerminal(): Terminal {
  const terminal = Terminal.opened.at(-1);
  if (!terminal) throw new Error('No terminal was opened');
  return terminal;
}

beforeEach(() => {
  Terminal.opened.length = 0;
});

describe('TerminalView', () => {
  it('sends keys, and shows and counts only what belongs to its own connection', () => {
    const desktop = installDesktop(ANSWERS);
    show(<TerminalView connectionId="s1" {...ONLINE} />);
    const terminal = lastTerminal();

    terminal.input('ls\r');
    desktop.emit('terminal:data', { sessionId: 'other', data: new TextEncoder().encode('secret') });
    desktop.emit('terminal:data', { sessionId: 's1', data: new TextEncoder().encode('ăbc') });

    expect(desktop.requestsTo('terminal:write')).toEqual([{ sessionId: 's1', data: 'ls\r' }]);
    expect(terminal.text).toBe('ăbc');
    expect(desktop.requestsTo('terminal:acknowledge')).toEqual([{ sessionId: 's1', bytes: 4 }]);
  });

  it('keeps its text when it reconnects, and drops the rest of a line meant for the old shell', () => {
    const desktop = installDesktop(ANSWERS);
    const { showAgain } = show(<TerminalView connectionId="s1" {...ONLINE} />);
    const terminal = lastTerminal();
    terminal.input('cd /old && ');
    desktop.emit('session:closed', { sessionId: 's1', wasLost: true });
    showAgain(<TerminalView connectionId="s1" {...ONLINE} isOnline={false} />);
    showAgain(<TerminalView connectionId="s2" {...ONLINE} hasReturned />);

    terminal.input('rm -rf *');
    terminal.input('\r');
    terminal.input('pwd\r');

    expect(Terminal.opened).toHaveLength(1);
    expect(terminal.text).toContain('Connection lost.');
    expect(terminal.text).toContain('Press Enter to start typing');
    expect(desktop.requestsTo('terminal:write')).toEqual([
      { sessionId: 's1', data: 'cd /old && ' },
      { sessionId: 's2', data: 'pwd\r' },
    ]);
  });

  it('types at once after a reconnect that the user asked for', () => {
    const desktop = installDesktop(ANSWERS);
    const { showAgain } = show(<TerminalView connectionId="s1" {...ONLINE} />);
    showAgain(<TerminalView connectionId="s1" {...ONLINE} isOnline={false} />);
    showAgain(<TerminalView connectionId="s2" {...ONLINE} />);

    lastTerminal().input('pwd');

    expect(desktop.requestsTo('terminal:write')).toEqual([{ sessionId: 's2', data: 'pwd' }]);
  });
});

describe('BroadcastBar', () => {
  function showTwo(): ReturnType<typeof show> & { desktop: ReturnType<typeof installDesktop> } {
    const desktop = installDesktop(ANSWERS);
    const { add } = useSessionStore.getState();
    add('s1', sampleHost('web-1'));
    add('s2', sampleHost('web-2'));
    return { desktop, ...show(<Everything />) };
  }

  function Everything(): React.ReactNode {
    const { sessions } = useSessionStore();
    return (
      <>
        {sessions.map(({ id, connectionId, status, hasReturned }) => (
          <TerminalView
            key={id}
            {...ONLINE}
            connectionId={connectionId}
            isOnline={status === 'online'}
            hasReturned={hasReturned}
          />
        ))}
        <BroadcastBar sessions={sessions} />
      </>
    );
  }

  it('types on the ticked servers only', async () => {
    const { desktop, user } = showTwo();

    lastTerminal().input('a');
    await user.click(screen.getByLabelText('web-2'));
    lastTerminal().input('b');
    await user.click(screen.getByRole('button', { name: /Stop/ }));

    expect(desktop.requestsTo('terminal:write')).toEqual([
      { sessionId: 's1', data: 'a' },
      { sessionId: 's2', data: 'a' },
      { sessionId: 's1', data: 'b' },
      { sessionId: 's1', data: '\u0003' },
    ]);
  });

  it('translates arrow keys for the server that needs it', () => {
    const { desktop } = showTwo();
    const [first] = Terminal.opened;
    if (first) first.modes.applicationCursorKeysMode = true;

    lastTerminal().input('\u001b[A');

    expect(desktop.requestsTo('terminal:write').map(({ data }) => data)).toEqual(['\u001bOA', '\u001b[A']);
  });

  it('leaves a server that came back unticked, so it never gets half of a command', async () => {
    const { desktop } = showTwo();
    act(() => {
      useSessionStore.getState().markDisconnected('s2', true);
      useSessionStore.getState().resume('s2', 's3');
    });

    await waitFor(() => {
      expect(screen.getByLabelText('web-2')).toHaveProperty('checked', false);
    });
    lastTerminal().input('x');
    expect(desktop.requestsTo('terminal:write')).toEqual([{ sessionId: 's1', data: 'x' }]);
  });
});
