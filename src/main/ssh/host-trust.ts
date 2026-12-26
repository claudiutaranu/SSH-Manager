import { createHash } from 'node:crypto';

import type { KnownHost, VaultData } from '../vault/vault-schema.js';
import { UntrustedHostKeyError } from './ssh-errors.js';

export type HostAddress = Pick<KnownHost, 'hostname' | 'port'>;

function isSameAddress(left: HostAddress, right: HostAddress): boolean {
  return left.hostname.toLowerCase() === right.hostname.toLowerCase() && left.port === right.port;
}

/** Same format as `ssh-keygen -lf`, so it can be compared with what the server reports. */
export function fingerprintOf(publicKey: Buffer): string {
  return `SHA256:${createHash('sha256').update(publicKey).digest('base64').replace(/=+$/, '')}`;
}

/** Returns null when the key is trusted, otherwise the reason to refuse the connection. */
export function findTrustProblem(
  address: HostAddress,
  presentedKey: Buffer,
  knownHosts: readonly KnownHost[],
): UntrustedHostKeyError | null {
  const publicKey = presentedKey.toString('base64');
  const known = knownHosts.find((candidate) => isSameAddress(candidate, address));
  if (known?.publicKey === publicKey) return null;
  return new UntrustedHostKeyError(`${address.hostname}:${address.port}`, known ? 'changed' : 'unknown', {
    publicKey,
    fingerprint: fingerprintOf(presentedKey),
  });
}

/** Meant for VaultService.update. Replaces any key saved earlier for the same address. */
export function trustHost(host: KnownHost): (data: VaultData) => VaultData {
  const { hostname, port, publicKey } = host;
  return (data) => ({
    ...data,
    knownHosts: [...data.knownHosts.filter((known) => !isSameAddress(known, host)), { hostname, port, publicKey }],
  });
}
