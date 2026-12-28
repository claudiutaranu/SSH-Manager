import { useEffect, useEffectEvent } from 'react';

/** For what must not wait behind the lock screen, such as a typed password. */
export function useWhenLocked(forget: () => void): void {
  const run = useEffectEvent(forget);
  useEffect(
    () =>
      window.desktop.subscribe('vault:locked', () => {
        run();
      }),
    [],
  );
}
