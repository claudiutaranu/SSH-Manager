import { useEffect, useState } from 'react';

import type { ConnectionStep } from '@shared/ipc-contract.js';

type Attempt = { hostId: string; steps: ConnectionStep[] };

/** Collects the log of the latest connection attempt. */
export function useConnectionSteps(): { steps: ConnectionStep[]; restart: (hostId: string) => void } {
  const [attempt, setAttempt] = useState<Attempt>({ hostId: '', steps: [] });

  useEffect(
    () =>
      window.desktop.subscribe('session:progress', ({ hostId, step }) => {
        setAttempt((current) => (current.hostId === hostId ? { hostId, steps: [...current.steps, step] } : current));
      }),
    [],
  );

  return {
    steps: attempt.steps,
    restart: (hostId) => {
      setAttempt({ hostId, steps: [] });
    },
  };
}
