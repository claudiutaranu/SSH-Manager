import { useRef, useState, type ReactNode } from 'react';

import type { HostSummary } from '@shared/ipc-contract.js';
import { request } from '../api/api-client.js';
import { describeError } from '../helpers/error-messages.js';
import { Toast } from '../ui/toast.js';
import { HostForm } from '../hosts/host-form.js';
import { HostSidebar } from '../hosts/host-sidebar.js';
import { HostTrustDialog } from '../sessions/host-trust-dialog.js';
import { ConnectionCard } from '../sessions/connection-card.js';
import { useConnecting } from '../sessions/use-connecting.js';
import { SessionPanel } from '../sessions/session-panel.js';
import { SettingsModal, type SettingsSection } from '../settings/settings-modal.js';
import { useQuitWarning } from './use-quit-warning.js';
import { useShortcuts } from './use-shortcuts.js';
import { useInventory } from '../api/use-inventory.js';
import { Welcome } from './welcome.js';

type OpenModal =
  { type: 'host'; host: HostSummary | null; groupId: string } | { type: 'settings'; section: SettingsSection };
type WorkspaceProps = { isActive: boolean; onNewRecoveryKey: (recoveryKey: string) => void };

function lockApp(): void {
  void request('vault:lock', null);
}

export function Workspace({ isActive, onNewRecoveryKey }: WorkspaceProps): ReactNode {
  const inventory = useInventory();
  const [modal, setModal] = useState<OpenModal | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useQuitWarning();

  const { steps, connecting, trusting, untrusted, rejectHost, missed, forgetMissed } = useConnecting();
  useShortcuts(isActive, {
    k: () => searchRef.current?.focus(),
    n: () => {
      // Never in the place of a form that is being filled in.
      setModal((current) => current ?? { type: 'host', host: null, groupId: '' });
    },
    l: lockApp,
  });

  const closeModal = (): void => {
    setModal(null);
  };
  const showRecoveryKey = (recoveryKey: string): void => {
    closeModal();
    onNewRecoveryKey(recoveryKey);
  };
  const addHost = (groupId: string): void => {
    setModal({ type: 'host', host: null, groupId });
  };

  return (
    <div className="workspace">
      <HostSidebar
        inventory={inventory}
        connectingId={connecting.isPending ? connecting.variables.host.id : null}
        onConnect={(host) => {
          connecting.mutate({ host, tabId: null });
        }}
        onEdit={(host) => {
          setModal({ type: 'host', host, groupId: host.groupId });
        }}
        searchRef={searchRef}
        onAdd={addHost}
        onOpenSettings={() => {
          setModal({ type: 'settings', section: 'import' });
        }}
        onLock={lockApp}
      />
      <SessionPanel
        inventory={inventory}
        isActive={isActive}
        onReconnect={({ id, host }) => {
          connecting.mutate({ host, tabId: id });
        }}
        welcome={
          <Welcome
            hasHosts={inventory.hosts.length > 0}
            onAdd={() => {
              addHost('');
            }}
            onImport={() => {
              setModal({ type: 'settings', section: 'import' });
            }}
          />
        }
      />
      {connecting.variables && (connecting.isPending || connecting.error) && (
        <ConnectionCard
          key={connecting.submittedAt}
          host={connecting.variables.host}
          steps={steps}
          error={connecting.error}
          onRetry={() => {
            connecting.mutate(connecting.variables);
          }}
          onEdit={() => {
            // It may have been edited since this attempt began.
            const { host: tried } = connecting.variables;
            const host = inventory.hosts.find(({ id }) => id === tried.id) ?? null;
            if (host) setModal({ type: 'host', host, groupId: host.groupId });
            connecting.reset();
          }}
          onClose={connecting.reset}
        />
      )}
      {missed && (
        <Toast
          text={`Could not connect to ${missed.host.label}. ${describeError(missed.error)}`}
          onDismiss={forgetMissed}
        />
      )}
      {trusting.error && <Toast text={describeError(trusting.error)} onDismiss={trusting.reset} />}
      {modal?.type === 'host' && (
        <HostForm
          key={modal.host?.id ?? 'new'}
          host={modal.host}
          groupId={modal.groupId}
          inventory={inventory}
          onClose={closeModal}
        />
      )}
      {modal?.type === 'settings' && (
        <SettingsModal initialSection={modal.section} onClose={closeModal} onNewRecoveryKey={showRecoveryKey} />
      )}
      {untrusted && (
        <HostTrustDialog
          untrusted={untrusted}
          isPending={trusting.isPending}
          onTrust={() => {
            trusting.mutate(untrusted);
          }}
          onClose={rejectHost}
        />
      )}
    </div>
  );
}
