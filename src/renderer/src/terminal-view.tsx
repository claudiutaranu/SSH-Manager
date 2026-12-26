import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, type ReactNode } from 'react';

import { request } from './api-client.js';
import { describeError } from './error-messages.js';
import type { Session } from './session-store.js';

const SCROLLBACK_LINES = 10_000;
/** xterm measures the font once, so main.tsx loads it before anything is drawn. */
export const TERMINAL_FONT = '"JetBrains Mono Variable", Menlo, Consolas, monospace';
const CLOSED_NOTICE = '\r\n\x1b[2mConexiunea s-a închis.\x1b[0m\r\n';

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

type TerminalViewProps = { sessionId: string; view: Session['view']; isActive: boolean };

export function TerminalView({ sessionId, view, isActive }: TerminalViewProps): ReactNode {
  const containerRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const { terminal, fit } = createTerminal();
    terminalRef.current = terminal;
    terminal.open(container);
    fit.fit();

    const showError = (error: unknown): void => { terminal.write(`\r\n${describeError(error)}\r\n`); };
    const typing = terminal.onData((data) => { request('terminal:write', { sessionId, data }).catch(showError); });
    const resizing = terminal.onResize(({ cols, rows }) => { void request('terminal:resize', { sessionId, columns: cols, rows }); });
    const stopData = window.desktop.subscribe('terminal:data', (event) => {
      if (event.sessionId !== sessionId) return;
      const bytes = event.data.byteLength;
      terminal.write(event.data, () => { void request('terminal:acknowledge', { sessionId, bytes }); });
    });
    const stopClosed = window.desktop.subscribe('session:closed', (event) => {
      if (event.sessionId === sessionId) terminal.write(CLOSED_NOTICE);
    });
    // A hidden tab has no size; fitting it would shrink the remote terminal to nothing.
    const observer = new ResizeObserver(() => { if (container.clientWidth > 0) fit.fit(); });
    observer.observe(container);
    request('terminal:open', { sessionId, columns: terminal.cols, rows: terminal.rows }).catch(showError);

    return () => {
      observer.disconnect();
      stopClosed();
      stopData();
      resizing.dispose();
      typing.dispose();
      terminal.dispose();
      terminalRef.current = null;
    };
  }, [sessionId]);

  useEffect(() => {
    if (isActive && view !== 'files') terminalRef.current?.focus();
  }, [isActive, view]);

  return <div className="terminal-holder" hidden={view === 'files'} ref={containerRef} />;
}
