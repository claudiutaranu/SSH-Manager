import type { ConnectResult } from '../../shared/ipc-contract.js';
import { trustHost } from '../ssh/host-trust.js';
import { UnknownHostKeyError } from '../ssh/ssh-errors.js';
import type { VaultHost } from '../vault/vault-schema.js';
import type { VaultService } from '../vault/vault-service.js';
import { AppError } from './app-error.js';
import type { SessionManager } from './session-manager.js';

type Dependencies = { vault: VaultService; sessions: SessionManager; agentSocket: () => string | undefined };

/** Connects saved hosts, and remembers unknown server keys until the user decides on them. */
export class Connector {
  private readonly dependencies: Dependencies;
  private readonly awaitingTrust = new Map<string, UnknownHostKeyError>();

  constructor(dependencies: Dependencies) {
    this.dependencies = dependencies;
  }

  async connect(hostId: string): Promise<ConnectResult> {
    const { vault, sessions, agentSocket } = this.dependencies;
    try {
      const options = { host: this.findHost(hostId), vault: vault.read(), agentSocket: agentSocket() };
      return { status: 'connected', sessionId: await sessions.connect(options) };
    } catch (error) {
      if (!(error instanceof UnknownHostKeyError)) throw error;
      this.awaitingTrust.set(hostId, error);
      return { status: 'untrusted', fingerprint: error.fingerprint };
    }
  }

  /** Trusts only a key that a server really presented and the user was shown. */
  async trust(hostId: string, fingerprint: string): Promise<void> {
    const pending = this.awaitingTrust.get(hostId);
    if (pending?.fingerprint !== fingerprint) throw new AppError('HOST_NOT_FOUND', 'There is no key waiting for a decision');
    const { hostname, port } = this.findHost(hostId);
    await this.dependencies.vault.update(trustHost({ hostname, port, publicKey: pending.publicKey }));
    this.awaitingTrust.delete(hostId);
  }

  private findHost(hostId: string): VaultHost {
    const host = this.dependencies.vault.read().hosts.find((candidate) => candidate.id === hostId);
    if (!host) throw new AppError('HOST_NOT_FOUND', 'The host no longer exists');
    return host;
  }
}
