import { VaultError } from '../../vault/vault-errors.js';
import { completed, type HandlerDependencies, type HandlersFor } from '../handler-types.js';

export function createVaultHandlers({
  vault,
  store,
  lock,
  revealVaultFile,
  quickUnlock,
}: HandlerDependencies): HandlersFor<'vault'> {
  return {
    'vault:status': async () => ({ exists: await store.exists(), unlocked: vault.isUnlocked }),
    'vault:create': async ({ password }) => ({ recoveryKey: await vault.create(password) }),
    'vault:unlock': async ({ password }) => {
      await vault.unlock(password);
      return completed(quickUnlock.refresh());
    },
    'vault:recover': async ({ recoveryKey, password }) => {
      const newRecoveryKey = await vault.recover(recoveryKey, password);
      await quickUnlock.refresh();
      return { recoveryKey: newRecoveryKey };
    },
    'vault:change-password': async ({ currentPassword, newPassword }) => {
      const recoveryKey = await vault.changePassword(currentPassword, newPassword);
      await quickUnlock.refresh();
      return { recoveryKey };
    },
    'vault:touch-id-status': () => quickUnlock.status(),
    'vault:touch-id-enable': () => {
      // Allowed while locked like every "vault:" request, but only an unlocked vault has a key to save.
      if (!vault.isUnlocked) throw new VaultError('LOCKED', 'Vault is locked');
      return completed(quickUnlock.enable());
    },
    'vault:touch-id-disable': () => completed(quickUnlock.disable()),
    'vault:touch-id-unlock': () => completed(quickUnlock.unlock()),
    'vault:lock': () => completed(lock()),
    'vault:reveal-file': () => {
      revealVaultFile();
      return null;
    },
  };
}
