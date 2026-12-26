import type { ConnectConfig } from 'ssh2';

import type { VaultData, VaultHost } from '../vault/vault-schema.js';
import { SshError } from './ssh-errors.js';

export type SshCredentials = Pick<ConnectConfig, 'agent' | 'password' | 'privateKey' | 'passphrase'>;

function agentCredentials(agentSocket: string | undefined): SshCredentials {
  if (!agentSocket) throw new SshError('MISSING_CREDENTIALS', 'No SSH agent is available');
  return { agent: agentSocket };
}

function keyCredentials(keyId: string, keys: VaultData['keys']): SshCredentials {
  const key = keys.find((candidate) => candidate.id === keyId);
  if (!key) throw new SshError('MISSING_CREDENTIALS', `Key ${keyId} is not in the vault`);
  return { privateKey: key.privateKey, ...(key.passphrase === null ? {} : { passphrase: key.passphrase }) };
}

export function resolveCredentials(
  host: VaultHost,
  keys: VaultData['keys'],
  agentSocket: string | undefined,
): SshCredentials {
  const { authentication } = host;
  switch (authentication.type) {
    case 'agent':
      return agentCredentials(agentSocket);
    case 'password':
      return { password: authentication.password };
    case 'key':
      return keyCredentials(authentication.keyId, keys);
  }
}
