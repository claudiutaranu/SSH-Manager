import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';

import { request } from '../api/api-client.js';
import { Gate } from '../gate/gate.js';
import { RecoveryKeyNotice } from '../gate/recovery-key-notice.js';
import { UnlockScreen } from '../gate/unlock-screen.js';
import { ActiveContext } from '../ui/active-context.js';
import { inventoryQuery } from '../api/use-inventory.js';
import { Workspace } from './workspace.js';
import { ErrorMessage } from '../ui/error-message.js';

const STATUS_KEY = ['vault-status'];

export function App(): ReactNode {
  const queryClient = useQueryClient();
  const status = useQuery({ queryKey: STATUS_KEY, queryFn: () => request('vault:status', null) });
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [wasUnlocked, setWasUnlocked] = useState(false);

  useEffect(
    () =>
      window.desktop.subscribe('vault:locked', () => {
        queryClient.removeQueries({ queryKey: inventoryQuery.queryKey });
        void queryClient.invalidateQueries({ queryKey: STATUS_KEY });
      }),
    [queryClient],
  );

  if (status.error)
    return (
      <Gate>
        <ErrorMessage error={status.error} />
      </Gate>
    );
  if (!status.data) return null;
  const { exists, unlocked } = status.data;
  const isGateOpen = unlocked && recoveryKey === null;

  /** Hosts are loaded before the lock screen goes away, so the list never shows up empty first. */
  const finishUnlock = async (newRecoveryKey: string | null): Promise<void> => {
    await queryClient.query(inventoryQuery);
    // One that is waiting to be written down stays, also when the app was locked in between.
    if (newRecoveryKey !== null) setRecoveryKey(newRecoveryKey);
    setWasUnlocked(true);
    await queryClient.invalidateQueries({ queryKey: STATUS_KEY });
  };

  return (
    <>
      {/* Kept mounted while locked, so open terminals survive. "inert" also blocks the keyboard. */}
      {wasUnlocked && (
        <div className="workspace-holder" inert={!isGateOpen} hidden={!isGateOpen}>
          <ActiveContext value={isGateOpen}>
            <Workspace isActive={isGateOpen} onNewRecoveryKey={setRecoveryKey} />
          </ActiveContext>
        </div>
      )}
      {unlocked && recoveryKey !== null && (
        <Gate>
          <RecoveryKeyNotice
            recoveryKey={recoveryKey}
            onConfirmed={() => {
              setRecoveryKey(null);
            }}
          />
        </Gate>
      )}
      {!unlocked && (
        <Gate>
          <UnlockScreen vaultExists={exists} onUnlocked={finishUnlock} />
        </Gate>
      )}
    </>
  );
}
