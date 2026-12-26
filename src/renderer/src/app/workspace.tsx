import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { HostSummary } from '@shared/ipc-contract.js';
import { request } from './api-client.js';
import { describeError } from './error-messages.js';
import { HostForm } from '../hosts/host-form.js';
import { HostSidebar } from '../hosts/host-sidebar.js';
import { HostTrustDialog, type UntrustedHost } from '../sessions/host-trust-dialog.js';
import { isShortcut } from './platform.js';
import { ConnectionCard } from '../sessions/connection-card.js';
import { useConnectionSteps } from '../sessions/use-connection-steps.js';
import { SessionPanel } from '../sessions/session-panel.js';
import { useSessionStore } from '../sessions/session-store.js';
import { SettingsModal, type SettingsSection } from '../settings/settings-modal.js';
import { useQuitWarning } from './use-quit-warning.js';
import { useInventory } from './use-inventory.js';
import { Welcome } from './welcome.js';

type OpenModal =
  { type: 'host'; host: HostSummary | null; groupId: string } | { type: 'settings'; section: SettingsSection };
/** Without a tab a new one is opened. */
type Connect = { host: HostSummary; tabId: string | null };
type WorkspaceProps = { isActive: boolean; onNewRecoveryKey: (recoveryKey: string) => void };

function lockApp(): void {
  void request('vault:lock', null);
}

async function trustHost({ host, fingerprint }: UntrustedHost): Promise<void> {
  await request('session:trust', { hostId: host.id, fingerprint });
}

export function Workspace({ isActive, onNewRecoveryKey }: WorkspaceProps): ReactNode {
  const inventory = useInventory();
  const [modal, setModal] = useState<OpenModal | null>(null);
  const [untrusted, setUntrusted] = useState<(UntrustedHost & Connect) | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const { add: addSession, resume } = useSessionStore();
  useQuitWarning();

  const { steps, restart } = useConnectionSteps();

  const connecting = useMutation({
    mutationFn: ({ host }: Connect) => request('session:connect', { hostId: host.id }),
    onMutate: ({ host }) => {
      restart(host.id);
    },
    onSuccess: (result, { host, tabId }) => {
      if (result.status === 'connected') {
        const isResumed = tabId !== null && resume(tabId, result.sessionId);
        if (!isResumed) addSession(result.sessionId, host);
      } else setUntrusted({ host, tabId, reason: result.reason, fingerprint: result.fingerprint });
    },
  });
  const trusting = useMutation({
    mutationFn: (target: UntrustedHost & Connect) => trustHost(target),
    onSuccess: (_result, { host, tabId }) => {
      setUntrusted(null);
      connecting.mutate({ host, tabId });
    },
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

  useEffect(() => {
    if (!isActive) return undefined;
    const handle = (event: KeyboardEvent): void => {
      if (isShortcut(event, 'k')) searchRef.current?.focus();
      else if (isShortcut(event, 'n')) setModal({ type: 'host', host: null, groupId: '' });
      else if (isShortcut(event, 'l')) lockApp();
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    // Capture runs before the terminal, which would otherwise swallow the keys.
    window.addEventListener('keydown', handle, true);
    return () => {
      window.removeEventListener('keydown', handle, true);
    };
  }, [isActive]);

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
            const { host } = connecting.variables;
            setModal({ type: 'host', host, groupId: host.groupId });
            connecting.reset();
          }}
          onClose={connecting.reset}
        />
      )}
      {trusting.error && (
        <div className="toast" role="alert">
          <p>{describeError(trusting.error)}</p>
          <button type="button" onClick={trusting.reset}>
            Dismiss
          </button>
        </div>
      )}
      {modal?.type === 'host' && (
        <HostForm host={modal.host} groupId={modal.groupId} inventory={inventory} onClose={closeModal} />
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
          onClose={() => {
            setUntrusted(null);
          }}
        />
      )}
    </div>
  );
}
