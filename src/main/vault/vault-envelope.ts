import type { KdfCost, VaultCrypto } from './vault-crypto.js';
import { VaultError } from './vault-errors.js';
import {
  VAULT_FORMAT,
  VAULT_VERSION,
  vaultDataSchema,
  type KdfSettings,
  type VaultData,
  type VaultFile,
} from './vault-schema.js';

type PasswordSlot = VaultFile['passwordSlot'];
type RecoverySlot = VaultFile['recoverySlot'];

export type SlotOwner = { vaultId: string; dataKey: Uint8Array };

/**
 * The data is encrypted once with a random data key. Each slot holds that data key, encrypted
 * for one way of unlocking. Associated data ties every box to its vault and purpose, so boxes
 * cannot be swapped between files or slots.
 */
export class VaultEnvelope {
  private readonly crypto: VaultCrypto;
  private readonly kdfCost: KdfCost;

  constructor(crypto: VaultCrypto, kdfCost: KdfCost) {
    this.crypto = crypto;
    this.kdfCost = kdfCost;
  }

  sealPasswordSlot(password: string, { vaultId, dataKey }: SlotOwner): PasswordSlot {
    const kdf = this.crypto.createKdfSettings(this.kdfCost);
    const key = this.crypto.derivePasswordKey(password, kdf);
    const box = this.crypto.seal(dataKey, { key, associatedData: this.passwordContext(vaultId, kdf) });
    this.crypto.wipe(key);
    return { kdf, box };
  }

  openPasswordSlot(password: string, file: VaultFile): Uint8Array | null {
    const { kdf, box } = file.passwordSlot;
    const key = this.crypto.derivePasswordKey(password, kdf);
    const dataKey = this.crypto.open(box, { key, associatedData: this.passwordContext(file.vaultId, kdf) });
    this.crypto.wipe(key);
    return dataKey;
  }

  sealRecoverySlot(secret: string, { vaultId, dataKey }: SlotOwner): RecoverySlot {
    const key = this.crypto.deriveRecoveryKey(secret, vaultId);
    const box = this.crypto.seal(dataKey, { key, associatedData: this.context(vaultId, 'recovery') });
    this.crypto.wipe(key);
    return { box };
  }

  openRecoverySlot(secret: string, file: VaultFile): Uint8Array | null {
    const key = this.crypto.deriveRecoveryKey(secret, file.vaultId);
    const associatedData = this.context(file.vaultId, 'recovery');
    const dataKey = this.crypto.open(file.recoverySlot.box, { key, associatedData });
    this.crypto.wipe(key);
    return dataKey;
  }

  sealPayload(data: VaultData, revision: number, { vaultId, dataKey }: SlotOwner): VaultFile['payload'] {
    const plaintext = new TextEncoder().encode(JSON.stringify(data));
    const associatedData = this.payloadContext(vaultId, revision);
    const box = this.crypto.seal(plaintext, { key: dataKey, associatedData });
    this.crypto.wipe(plaintext);
    return box;
  }

  openPayload(file: VaultFile, dataKey: Uint8Array): VaultData {
    const associatedData = this.payloadContext(file.vaultId, file.revision);
    const plaintext = this.crypto.open(file.payload, { key: dataKey, associatedData });
    if (!plaintext) throw new VaultError('CORRUPTED', `Vault ${file.vaultId}: contents failed authentication`);

    const content: unknown = JSON.parse(new TextDecoder().decode(plaintext));
    this.crypto.wipe(plaintext);
    const parsed = vaultDataSchema.safeParse(content);
    // The Zod error is left out on purpose: it can describe decrypted values.
    if (!parsed.success) throw new VaultError('CORRUPTED', `Vault ${file.vaultId}: contents have an invalid shape`);
    return parsed.data;
  }

  private passwordContext(vaultId: string, kdf: KdfSettings): string {
    const settings = [kdf.algorithm, kdf.operations, kdf.memoryBytes, kdf.salt].join('|');
    return `${this.context(vaultId, 'password')}|${settings}`;
  }

  private payloadContext(vaultId: string, revision: number): string {
    return `${this.context(vaultId, 'payload')}|${revision}`;
  }

  private context(vaultId: string, purpose: string): string {
    return [VAULT_FORMAT, VAULT_VERSION, vaultId, purpose].join('|');
  }
}
