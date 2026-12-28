import { useEffect, useEffectEvent } from 'react';

import { isShortcut } from '../helpers/platform.js';

/** Runs an action for its letter, pressed together with the keys that shortcuts use on this system. */
export function useShortcuts(isActive: boolean, actions: Readonly<Record<string, () => void>>): void {
  const handle = useEffectEvent((event: KeyboardEvent): void => {
    const action = Object.entries(actions).find(([key]) => isShortcut(event, key))?.[1];
    if (!action) return;
    action();
    event.preventDefault();
    event.stopPropagation();
  });

  useEffect(() => {
    if (!isActive) return undefined;
    const listener = (event: KeyboardEvent): void => {
      handle(event);
    };
    // Capture runs before the terminal, which would otherwise swallow the keys.
    window.addEventListener('keydown', listener, true);
    return () => {
      window.removeEventListener('keydown', listener, true);
    };
  }, [isActive]);
}
