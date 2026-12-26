import ssh2 from 'ssh2';

import type { KeyInput } from '@shared/host-input.js';
import { SshError } from '../ssh/ssh-errors.js';
import { AppError } from '../app/app-error.js';
import type { VaultChange } from './hosts.js';

/** Checks the key now, so a bad paste is reported here and not at the first connection. */
export function saveKey(id: string, { label, privateKey, passphrase }: KeyInput): VaultChange {
  const parsed = ssh2.utils.parseKey(privateKey, passphrase);
  if (parsed instanceof Error) {
    throw new SshError('MISSING_CREDENTIALS', 'The private key or its passphrase is not valid', { cause: parsed });
  }
  const key = { id, label, privateKey: `${privateKey}\n`, passphrase: passphrase === '' ? null : passphrase };
  return (data) => ({ ...data, keys: [...data.keys, key] });
}

export function renameKey(id: string, label: string): VaultChange {
  return (data) => ({ ...data, keys: data.keys.map((key) => (key.id === id ? { ...key, label } : key)) });
}

export function deleteKey(id: string): VaultChange {
  return (data) => {
    const isUsed = data.hosts.some(
      ({ authentication }) => authentication.type === 'key' && authentication.keyId === id,
    );
    if (isUsed) throw new AppError('KEY_IN_USE', 'A host still uses this key');
    return { ...data, keys: data.keys.filter((key) => key.id !== id) };
  };
}

/** Moves the hosts of the copies to the kept key, then removes the copies. */
export function mergeKeys(keptId: string, copyIds: ReadonlySet<string>): VaultChange {
  return (data) => ({
    ...data,
    keys: data.keys.filter((key) => key.id === keptId || !copyIds.has(key.id)),
    hosts: data.hosts.map((host) => {
      const { authentication } = host;
      if (authentication.type !== 'key' || !copyIds.has(authentication.keyId)) return host;
      return { ...host, authentication: { type: 'key', keyId: keptId } };
    }),
  });
}
