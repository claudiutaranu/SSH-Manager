import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import type { HostSummary } from '../../shared/ipc-contract.js';
import { request } from './api-client.js';
import { describeError } from './error-messages.js';
import { HostForm } from './host-form.js';
import { HostSidebar } from './host-sidebar.js';
import { Modal } from './modal.js';
import { isShortcut } from './platform.js';
import { SessionPanel } from './session-panel.js';
import { useSessionStore } from './session-store.js';
import { SettingsModal, type SettingsSection } from './settings-modal.js';
import { useInventory } from './use-inventory.js';
import { Welcome } from './welcome.js';

type OpenModal = { type: 'host'; host: HostSummary | null } | { type: 'settings'; section: SettingsSection };
type WorkspaceProps = { isActive: boolean; onNewRecoveryKey: (recoveryKey: string) => void };
type UntrustedHost = { host: HostSummary; fingerprint: string };

function lockApp(): void {
  void request('vault:lock', null);
}

async function trustHost({ host, fingerprint }: UntrustedHost): Promise<void> {
  await request('session:trust', { hostId: host.id, fingerprint });
}

export function Workspace({ isActive, onNewRecoveryKey }: WorkspaceProps): ReactNode {
  const inventory = useInventory();
  const [modal, setModal] = useState<OpenModal | null>(null);
  const [untrusted, setUntrusted] = useState<UntrustedHost | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const addSession = useSessionStore((state) => state.add);

  const connecting = useMutation({
    mutationFn: (host: HostSummary) => request('session:connect', { hostId: host.id }),
    onSuccess: (result, host) => {
      if (result.status === 'connected') addSession(result.sessionId, host);
      else setUntrusted({ host, fingerprint: result.fingerprint });
    },
  });
  const trusting = useMutation({
    mutationFn: trustHost,
    onSuccess: (_result, { host }) => {
      setUntrusted(null);
      connecting.mutate(host);
    },
  });
  const failure = connecting.error ?? trusting.error;
  const closeModal = (): void => { setModal(null); };
  const addHost = (): void => { setModal({ type: 'host', host: null }); };

  useEffect(() => {
    if (!isActive) return undefined;
    const handle = (event: KeyboardEvent): void => {
      if (isShortcut(event, 'k')) searchRef.current?.focus();
      else if (isShortcut(event, 'n')) setModal({ type: 'host', host: null });
      else if (isShortcut(event, 'l')) lockApp();
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    // Capture runs before the terminal, which would otherwise swallow the keys.
    window.addEventListener('keydown', handle, true);
    return () => { window.removeEventListener('keydown', handle, true); };
  }, [isActive]);

  return (
    <div className="workspace">
      <HostSidebar
        hosts={inventory.hosts}
        connectingId={connecting.isPending ? connecting.variables.id : null}
        onConnect={connecting.mutate}
        onEdit={(host) => { setModal({ type: 'host', host }); }}
        searchRef={searchRef}
        onAdd={addHost}
        onOpenSettings={() => { setModal({ type: 'settings', section: 'keys' }); }}
        onLock={lockApp}
      />
      <SessionPanel
        isActive={isActive}
        onReconnect={connecting.mutate}
        welcome={<Welcome hasHosts={inventory.hosts.length > 0} onAdd={addHost} onImport={() => { setModal({ type: 'settings', section: 'import' }); }} />}
      />
      {failure && (
        <div className="toast" role="alert">
          <p>{describeError(failure)}</p>
          <button type="button" onClick={() => { connecting.reset(); trusting.reset(); }}>Am înțeles</button>
        </div>
      )}
      {modal?.type === 'host' && <HostForm host={modal.host} inventory={inventory} onClose={closeModal} />}
      {modal?.type === 'settings' && <SettingsModal keys={inventory.keys} initialSection={modal.section} onClose={closeModal} onNewRecoveryKey={onNewRecoveryKey} />}
      {untrusted && (
        <Modal title="Server nou" onClose={() => { setUntrusted(null); }}>
          <p>{`Te conectezi prima dată la ${untrusted.host.hostname}. Compară amprenta cu cea a serverului înainte să ai încredere în el:`}</p>
          <code className="fingerprint">{untrusted.fingerprint}</code>
          <p>Pe server o vezi cu <code>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code>.</p>
          <div className="actions">
            <button type="button" onClick={() => { setUntrusted(null); }}>Renunță</button>
            <button className="primary" type="button" disabled={trusting.isPending} onClick={() => { trusting.mutate(untrusted); }}>Am încredere, conectează</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
