import { randomUUID } from 'node:crypto';

import type { HostInput } from '@shared/host-input.js';
import type { Inventory } from '@shared/ipc-contract.js';
import type { VaultData, VaultHost } from '../vault/vault-schema.js';
import { AppError } from '../app-error.js';
import type { KeyCatalog } from './key-catalog.js';

export type VaultChange = (data: VaultData) => VaultData;

export function toInventory({ hosts, keys, folders }: VaultData, catalog: KeyCatalog): Inventory {
  return {
    hosts: hosts.map(({ id, label, icon, hostname, port, username, folderId, authentication }) => ({
      id,
      label,
      icon,
      hostname,
      port,
      username,
      groupId: folderId ?? '',
      authentication: authentication.type,
      keyId: authentication.type === 'key' ? authentication.keyId : '',
    })),
    keys: keys.map((key) => catalog.describe(key)),
    groups: folders,
  };
}

function toAuthentication(input: HostInput, current: VaultHost | undefined): VaultHost['authentication'] {
  switch (input.authentication) {
    case 'agent':
      return { type: 'agent' };
    case 'key':
      return { type: 'key', keyId: input.keyId };
    case 'password': {
      if (input.password !== '') return { type: 'password', password: input.password };
      if (current?.authentication.type === 'password') return current.authentication;
      throw new AppError('PASSWORD_REQUIRED', 'This host has no saved password');
    }
  }
}

export function saveHost(input: HostInput): VaultChange {
  return (data) => {
    const current = data.hosts.find((host) => host.id === input.id);
    if (input.id !== null && !current) throw new AppError('HOST_NOT_FOUND', 'The host no longer exists');
    const { label, icon, hostname, port, username } = input;
    const host: VaultHost = {
      id: current?.id ?? randomUUID(),
      label,
      icon,
      hostname,
      port,
      username,
      folderId: input.groupId === '' ? null : input.groupId,
      authentication: toAuthentication(input, current),
      databases: current?.databases ?? [],
    };
    const hosts = current ? data.hosts.map((item) => (item.id === host.id ? host : item)) : [...data.hosts, host];
    return { ...data, hosts };
  };
}

/** Null when the host is gone or does not use a password. */
export function readSavedPassword({ hosts }: VaultData, id: string): string | null {
  const authentication = hosts.find((host) => host.id === id)?.authentication;
  return authentication?.type === 'password' ? authentication.password : null;
}

export function deleteHost(id: string): VaultChange {
  return (data) => ({ ...data, hosts: data.hosts.filter((host) => host.id !== id) });
}
