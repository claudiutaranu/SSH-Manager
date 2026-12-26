import { DEFAULT_KDF_COST, VaultCrypto, type KdfCost } from './vault-crypto.js';
import { VaultEnvelope } from './vault-envelope.js';
import { VaultService } from './vault-service.js';
import { VaultStore, type VaultStoreOptions } from './vault-store.js';

/** Wires the vault together. The app calls this once, from the Electron main process. */
export async function createVault(
  storeOptions: VaultStoreOptions,
  kdfCost: KdfCost = DEFAULT_KDF_COST,
): Promise<{ vault: VaultService; store: VaultStore; crypto: VaultCrypto }> {
  const crypto = await VaultCrypto.load();
  const store = new VaultStore(storeOptions);
  return { vault: new VaultService({ crypto, envelope: new VaultEnvelope(crypto, kdfCost), store }), store, crypto };
}
