import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

import { useEditorStore } from '@renderer/editor/editor-store.js';
import { useSessionStore } from '@renderer/sessions/session-store.js';

const WINDOW_SIZE = 600;

// jsdom draws nothing, so everything has the same size here and nothing ever changes it.
for (const size of ['offsetHeight', 'offsetWidth', 'clientWidth', 'clientHeight']) {
  Object.defineProperty(HTMLElement.prototype, size, { configurable: true, get: () => WINDOW_SIZE });
}
globalThis.ResizeObserver = class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};
HTMLDialogElement.prototype.showModal = function (): void {
  this.open = true;
};
HTMLDialogElement.prototype.close = function (): void {
  this.open = false;
};

HTMLElement.prototype.scrollIntoView = (): void => undefined;

const firstSessions = useSessionStore.getInitialState();
const firstFiles = useEditorStore.getInitialState();

afterEach(() => {
  cleanup();
  localStorage.clear();
  useSessionStore.setState(firstSessions, true);
  useEditorStore.setState(firstFiles, true);
});
