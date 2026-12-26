import type { ReactNode } from 'react';

import type { HostSummary } from '@shared/ipc-contract.js';

import { Modal } from '../ui/modal.js';

export type UntrustedHost = { host: HostSummary; reason: 'unknown' | 'changed'; fingerprint: string };

type HostTrustDialogProps = { untrusted: UntrustedHost; isPending: boolean; onTrust: () => void; onClose: () => void };

export function HostTrustDialog({ untrusted, isPending, onTrust, onClose }: HostTrustDialogProps): ReactNode {
  const { host, reason, fingerprint } = untrusted;
  const isChanged = reason === 'changed';

  return (
    <Modal title={isChanged ? 'The server key has changed' : 'New server'} onClose={onClose}>
      {isChanged ? (
        <p className="error" role="alert">
          {`${host.hostname} no longer has the key you trusted. The server may have been reinstalled, or someone may be impersonating it. Continue only if you know why it changed.`}
        </p>
      ) : (
        <p>{`This is your first connection to ${host.hostname}. Compare this fingerprint with the server's before you trust it:`}</p>
      )}
      <code className="fingerprint">{fingerprint}</code>
      <p>
        To see it on the server, run <code>ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub</code>.
      </p>
      <div className="actions">
        {isChanged && (
          <button className="danger" type="button" disabled={isPending} onClick={onTrust}>
            Replace the saved key
          </button>
        )}
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        {!isChanged && (
          <button className="primary" type="button" disabled={isPending} onClick={onTrust}>
            Trust and connect
          </button>
        )}
      </div>
    </Modal>
  );
}
