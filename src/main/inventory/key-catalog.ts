import ssh2 from 'ssh2';

import type { KeySummary } from '@shared/ipc-contract.js';
import { fingerprintOf } from '../ssh/host-trust.js';
import type { VaultData } from '../vault/vault-schema.js';
import { readOpenSshPublicKey } from './openssh-public-key.js';

type StoredKey = VaultData['keys'][number];
export type PublicPart = Omit<KeySummary, 'id' | 'label'>;

const UNREADABLE: PublicPart = { type: '', fingerprint: '', publicKey: '' };

function toPublicPart(type: string, bytes: Buffer): PublicPart {
  return { type, fingerprint: fingerprintOf(bytes), publicKey: `${type} ${bytes.toString('base64')}` };
}

/** Opens the key, so an empty result also means that it cannot be used with this passphrase. */
export function readPublicPart({ privateKey, passphrase }: Pick<StoredKey, 'privateKey' | 'passphrase'>): PublicPart {
  const parsed = ssh2.utils.parseKey(privateKey, passphrase ?? undefined);
  return parsed instanceof Error ? UNREADABLE : toPublicPart(parsed.type, parsed.getPublicSSH());
}

/** Keys in the vault were opened when they were saved, so describing them does not need the passphrase. */
function describeSavedKey(key: StoredKey): PublicPart {
  const known = readOpenSshPublicKey(key.privateKey);
  return known ? toPublicPart(known.type, known.bytes) : readPublicPart(key);
}

/**
 * Describes keys without their secrets. Results are kept because older key formats still have
 * to be unlocked, which is slow, and a saved key never changes apart from its label.
 */
export class KeyCatalog {
  private readonly publicParts = new Map<string, PublicPart>();

  describe(key: StoredKey): KeySummary {
    const known = this.publicParts.get(key.id) ?? describeSavedKey(key);
    this.publicParts.set(key.id, known);
    return { id: key.id, label: key.label, ...known };
  }
}
