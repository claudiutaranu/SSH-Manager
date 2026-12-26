import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, type ReactNode } from 'react';

import { request } from '../app/api-client.js';
import { registerTerminal } from './open-terminals.js';
import { describeError } from '../app/error-messages.js';

const SCROLLBACK_LINES = 10_000;
/** xterm measures the font once, so main.tsx loads it before anything is drawn. */
export const TERMINAL_FONT = '"JetBrains Mono Variable", Menlo, Consolas, monospace';
const LOST_NOTICE = '\r\n\x1b[2mConnection lost.\x1b[0m\r\n';
const RECONNECTED_NOTICE = '\x1b[2mReconnected. This is a new shell.\x1b[0m\r\n';
const PRESS_ENTER_NOTICE = '\x1b[33mPress Enter to start typing in it.\x1b[0m\r\n';
const ENTER = '\r';
const CLOSED_NOTICE = '\r\n\x1b[2mConnection closed.\x1b[0m\r\n';

const TERMINAL_THEME = {
  background: '#1B1A1A',
  foreground: '#E9ECEA',
  cursor: '#00E600',
  cursorAccent: '#1B1A1A',
  selectionBackground: '#006B3C',
  black: '#3A3738',
  brightBlack: '#8B928E',
  red: '#FF7B72',
  brightRed: '#FF9C95',
  green: '#4CD97B',
  brightGreen: '#00E600',
  yellow: '#E8C15A',
  brightYellow: '#F5D98B',
  blue: '#74A9F7',
  brightBlue: '#9CC3FF',
  magenta: '#D18FE8',
  brightMagenta: '#E3B1F4',
  cyan: '#5CCFCF',
  brightCyan: '#8BE4E4',
  white: '#D5DAD7',
  brightWhite: '#FFFFFF',
};

function createTerminal(): { terminal: Terminal; fit: FitAddon } {
  const terminal = new Terminal({
    cursorBlink: true,
    fontFamily: TERMINAL_FONT,
    fontSize: 13,
    lineHeight: 1.2,
    scrollback: SCROLLBACK_LINES,
    theme: TERMINAL_THEME,
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  return { terminal, fit };
}

/** A program that filled the screen or used the mouse may have been cut off before it could clean up. */
function restoreScreen(terminal: Terminal): void {
  if (terminal.buffer.active.type === 'alternate') terminal.write('\x1b[?1049l');
  terminal.write('\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[!p');
}

type TerminalViewProps = {
  connectionId: string;
  isOnline: boolean;
  hasReturned: boolean;
  isVisible: boolean;
  isActive: boolean;
};

/** Keeps its text when the connection is lost, and goes on below it once there is a new one. */
export function TerminalView({
  connectionId,
  isOnline,
  hasReturned,
  isVisible,
  isActive,
}: TerminalViewProps): ReactNode {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const hadConnectionRef = useRef(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const { terminal, fit } = createTerminal();
    terminalRef.current = terminal;
    terminal.open(container);
    fit.fit();
    // A hidden tab has no size; fitting it would shrink the remote terminal to nothing.
    const observer = new ResizeObserver(() => {
      if (container.clientWidth > 0) fit.fit();
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
      terminal.dispose();
      terminalRef.current = null;
    };
  }, []);

  useEffect(() => {
    const terminal = terminalRef.current;
    if (!terminal || !isOnline) return undefined;
    if (hadConnectionRef.current) terminal.write(RECONNECTED_NOTICE);
    if (hasReturned) terminal.write(PRESS_ENTER_NOTICE);
    let isWaitingForEnter = hasReturned;
    hadConnectionRef.current = true;

    const showError = (error: unknown): void => {
      terminal.write(`\r\n${describeError(error)}\r\n`);
    };
    const unregister = registerTerminal(connectionId, terminal);
    const typing = terminal.onData((data) => {
      // The end of "cd /old && rm -rf *" must not run here, in another folder. The first Enter ends that line.
      if (isWaitingForEnter) {
        isWaitingForEnter = !data.includes(ENTER);
        return;
      }
      request('terminal:write', { sessionId: connectionId, data }).catch(showError);
    });
    const resizing = terminal.onResize(({ cols, rows }) => {
      void request('terminal:resize', { sessionId: connectionId, columns: cols, rows });
    });
    const stopData = window.desktop.subscribe('terminal:data', (event) => {
      if (event.sessionId !== connectionId) return;
      const bytes = event.data.byteLength;
      terminal.write(event.data, () => {
        void request('terminal:acknowledge', { sessionId: connectionId, bytes });
      });
    });
    const stopClosed = window.desktop.subscribe('session:closed', (event) => {
      if (event.sessionId !== connectionId) return;
      restoreScreen(terminal);
      terminal.write(event.wasLost ? LOST_NOTICE : CLOSED_NOTICE);
    });
    request('terminal:open', { sessionId: connectionId, columns: terminal.cols, rows: terminal.rows }).catch(showError);

    return () => {
      unregister();
      stopClosed();
      stopData();
      resizing.dispose();
      typing.dispose();
    };
  }, [connectionId, isOnline, hasReturned]);

  useEffect(() => {
    if (isActive && isVisible) terminalRef.current?.focus();
  }, [isActive, isVisible]);

  return <div className="terminal-holder" hidden={!isVisible} ref={containerRef} />;
}
