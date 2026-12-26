import sodium from 'libsodium-wrappers-sumo';

import type { KdfSettings, SealedBox } from './vault-schema.js';

export type KdfCost = Pick<KdfSettings, 'operations' | 'memoryBytes'>;

export type SealContext = { key: Uint8Array; associatedData: string };

/** libsodium's MODERATE preset: slow enough to hurt guessing, fast enough for daily unlocks. */
export const DEFAULT_KDF_COST: KdfCost = { operations: 3, memoryBytes: 256 * 1024 * 1024 };

const KEY_BYTES = 32;

/** Thin wrapper over libsodium. No cryptography of our own lives in this project. */
export class VaultCrypto {
  private constructor() {}

  static async load(): Promise<VaultCrypto> {
    await sodium.ready;
    return new VaultCrypto();
  }

  createKey(): Uint8Array {
    return sodium.randombytes_buf(KEY_BYTES);
  }

  randomBytes(length: number): Uint8Array {
    return sodium.randombytes_buf(length);
  }

  createKdfSettings(cost: KdfCost): KdfSettings {
    const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
    return { algorithm: 'argon2id13', ...cost, salt: this.encode(salt) };
  }

  derivePasswordKey(password: string, kdf: KdfSettings): Uint8Array {
    // The same accented letter can be typed as different code points on different keyboards.
    return sodium.crypto_pwhash(
      KEY_BYTES,
      password.normalize('NFKC'),
      this.decode(kdf.salt),
      kdf.operations,
      kdf.memoryBytes,
      sodium.crypto_pwhash_ALG_ARGON2ID13,
    );
  }

  hash(message: string, length: number): Uint8Array {
    return sodium.crypto_generichash(length, message, null);
  }

  /** A plain hash is enough only because recovery keys are random, unlike passwords. */
  deriveRecoveryKey(secret: string, vaultId: string): Uint8Array {
    return this.hash(`recovery-slot|${vaultId}|${secret}`, KEY_BYTES);
  }

  seal(plaintext: Uint8Array, context: SealContext): SealedBox {
    const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
    const ciphertext = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
      plaintext,
      context.associatedData,
      null,
      nonce,
      context.key,
    );
    return { nonce: this.encode(nonce), ciphertext: this.encode(ciphertext) };
  }

  /** Returns null when the key is wrong or the data was altered; the two look identical. */
  open(box: SealedBox, context: SealContext): Uint8Array | null {
    try {
      return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
        null,
        this.decode(box.ciphertext),
        context.associatedData,
        this.decode(box.nonce),
        context.key,
      );
    } catch {
      return null;
    }
  }

  wipe(secret: Uint8Array): void {
    sodium.memzero(secret);
  }

  /** Text form of a key, for storage that only takes text. */
  keyToText(key: Uint8Array): string {
    return this.encode(key);
  }

  keyFromText(text: string): Uint8Array {
    return this.decode(text);
  }

  private encode(bytes: Uint8Array): string {
    return sodium.to_base64(bytes, sodium.base64_variants.ORIGINAL);
  }

  private decode(text: string): Uint8Array {
    return sodium.from_base64(text, sodium.base64_variants.ORIGINAL);
  }
}
