import type { ConnectionStep, ConnectResult } from '@shared/ipc-contract.js';
import { trustHost, type HostAddress } from '../ssh/host-trust.js';
import { UntrustedHostKeyError } from '../ssh/ssh-errors.js';
import type { VaultHost } from '../vault/vault-schema.js';
import type { VaultService } from '../vault/vault-service.js';
import { AppError } from '../app/app-error.js';
import type { SessionManager } from './session-manager.js';

type Dependencies = {
  vault: VaultService;
  sessions: SessionManager;
  agentSocket: () => string | undefined;
  reportStep: (hostId: string, step: ConnectionStep) => void;
};

/** The address goes with the key, so editing the host meanwhile cannot move the trust elsewhere. */
type PendingTrust = { address: HostAddress; identity: UntrustedHostKeyError['identity'] };

/** Connects saved hosts, and remembers untrusted server keys until the user decides on them. */
export class Connector {
  private readonly dependencies: Dependencies;
  private readonly awaitingTrust = new Map<string, PendingTrust>();

  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
  }

  async connect(hostId: string): Promise<ConnectResult> {
    const { vault, sessions, agentSocket, reportStep } = this.dependencies;
    const host = this.findHost(hostId);
    try {
      const options = {
        host,
        vault: vault.read(),
        agentSocket: agentSocket(),
        onStep: (step: ConnectionStep) => {
          reportStep(hostId, step);
        },
      };
      return { status: 'connected', sessionId: await sessions.connect(options) };
    } catch (error) {
      if (!(error instanceof UntrustedHostKeyError)) throw error;
      const { hostname, port } = host;
      this.awaitingTrust.set(hostId, { address: { hostname, port }, identity: error.identity });
      return { status: 'untrusted', reason: error.reason, fingerprint: error.identity.fingerprint };
    }
  }

  /** Trusts only a key that a server really presented and the user was shown. */
  async trust(hostId: string, fingerprint: string): Promise<void> {
    const pending = this.awaitingTrust.get(hostId);
    if (pending?.identity.fingerprint !== fingerprint)
      throw new AppError('HOST_NOT_FOUND', 'There is no key waiting for a decision');
    await this.dependencies.vault.update(trustHost({ ...pending.address, publicKey: pending.identity.publicKey }));
    this.awaitingTrust.delete(hostId);
  }

  private findHost(hostId: string): VaultHost {
    const host = this.dependencies.vault.read().hosts.find((candidate) => candidate.id === hostId);
    if (!host) throw new AppError('HOST_NOT_FOUND', 'The host no longer exists');
    return host;
  }
}
