import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';

import { request } from './api-client.js';
import { describeError } from './error-messages.js';
import { Gate } from './gate.js';
import { RecoveryKeyNotice } from './recovery-key-notice.js';
import { UnlockScreen } from './unlock-screen.js';
import { Workspace } from './workspace.js';

const STATUS_KEY = ['vault-status'];

export function App(): ReactNode {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: STATUS_KEY, queryFn: () => request('vault:status', null) });
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [wasUnlocked, setWasUnlocked] = useState(false);

  useEffect(
    () => window.desktop.subscribe('vault:locked', () => {
      queryClient.removeQueries({ queryKey: ['inventory'] });
      void queryClient.invalidateQueries({ queryKey: STATUS_KEY });
    }),
    [queryClient],
  );

  if (status.error) return <Gate><p className="error" role="alert">{describeError(status.error)}</p></Gate>;
  if (!status.data) return null;
  const { exists, unlocked } = status.data;
  const isGateOpen = unlocked && recoveryKey === null;

  const finishUnlock = (newRecoveryKey: string | null): void => {
    setRecoveryKey(newRecoveryKey);
    setWasUnlocked(true);
    void queryClient.invalidateQueries({ queryKey: STATUS_KEY });
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
  };

  return (
    <>
      {/* Kept mounted while locked, so open terminals survive. "inert" also blocks the keyboard. */}
      {wasUnlocked && <div className="workspace-holder" inert={!isGateOpen} hidden={!isGateOpen}><Workspace isActive={isGateOpen} onNewRecoveryKey={setRecoveryKey} /></div>}
      {recoveryKey !== null && <Gate><RecoveryKeyNotice recoveryKey={recoveryKey} onConfirmed={() => { setRecoveryKey(null); }} /></Gate>}
      {recoveryKey === null && !unlocked && <Gate><UnlockScreen vaultExists={exists} onUnlocked={finishUnlock} /></Gate>}
    </>
  );
}
