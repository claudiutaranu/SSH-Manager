import type { Terminal } from '@xterm/xterm';

import { toCursorMode } from '@shared/shared-typing.js';

/** The terminals that are connected now, by connection. Lets one keyboard serve several of them. */
const terminals = new Map<string, Terminal>();

export function registerTerminal(connectionId: string, terminal: Terminal): () => void {
  terminals.set(connectionId, terminal);
  return () => {
    terminals.delete(connectionId);
  };
}

export function typeInto(connectionIds: readonly string[], data: string): void {
  for (const id of connectionIds) {
    const terminal = terminals.get(id);
    terminal?.input(toCursorMode(data, terminal.modes.applicationCursorKeysMode));
  }
}

/** Unlike typing, a shell can tell a paste apart, and does not run its lines one by one. */
export function pasteInto(connectionIds: readonly string[], text: string): void {
  for (const id of connectionIds) terminals.get(id)?.paste(text);
}
