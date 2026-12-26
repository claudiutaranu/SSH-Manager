import { randomUUID } from 'node:crypto';

import ssh2 from 'ssh2';

import type { HostInput, KeyInput } from '../../shared/host-input.js';
import type { Inventory } from '../../shared/ipc-contract.js';
import { SshError } from '../ssh/ssh-errors.js';
import type { VaultData, VaultHost } from '../vault/vault-schema.js';
import { AppError } from './app-error.js';

type VaultChange = (data: VaultData) => VaultData;

export function toInventory({ hosts, keys, folders }: VaultData): Inventory {
  const folderLabels = new Map(folders.map((folder) => [folder.id, folder.label]));
  return {
    hosts: hosts.map(({ id, label, hostname, port, username, folderId, authentication }) => ({
      id,
      label,
      hostname,
      port,
      username,
      folder: folderId === null ? '' : (folderLabels.get(folderId) ?? ''),
      authentication: authentication.type,
      keyId: authentication.type === 'key' ? authentication.keyId : '',
    })),
    keys: keys.map(({ id, label }) => ({ id, label })),
  };
}

/** Folders exist only while a host uses them, so there is nothing extra for the user to manage. */
export function pruneFolders(data: VaultData): VaultData {
  const usedIds = new Set(data.hosts.map((host) => host.folderId));
  return { ...data, folders: data.folders.filter((folder) => usedIds.has(folder.id)) };
}

export function ensureFolder(data: VaultData, label: string): { data: VaultData; folderId: string | null } {
  if (label === '') return { data, folderId: null };
  const existing = data.folders.find((folder) => folder.label.toLowerCase() === label.toLowerCase());
  if (existing) return { data, folderId: existing.id };
  const folder = { id: randomUUID(), label };
  return { data: { ...data, folders: [...data.folders, folder] }, folderId: folder.id };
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
  return (original) => {
    const current = original.hosts.find((host) => host.id === input.id);
    if (input.id !== null && !current) throw new AppError('HOST_NOT_FOUND', 'The host no longer exists');
    const { data, folderId } = ensureFolder(original, input.folder);
    const { label, hostname, port, username } = input;
    const host: VaultHost = {
      id: current?.id ?? randomUUID(),
      label,
      hostname,
      port,
      username,
      folderId,
      authentication: toAuthentication(input, current),
    };
    const hosts = current ? data.hosts.map((item) => (item.id === host.id ? host : item)) : [...data.hosts, host];
    return pruneFolders({ ...data, hosts });
  };
}

export function deleteHost(id: string): VaultChange {
  return (data) => pruneFolders({ ...data, hosts: data.hosts.filter((host) => host.id !== id) });
}

/** Checks the key now, so a bad paste is reported here and not at the first connection. */
export function saveKey({ label, privateKey, passphrase }: KeyInput): VaultChange {
  const parsed = ssh2.utils.parseKey(privateKey, passphrase);
  if (parsed instanceof Error) {
    throw new SshError('MISSING_CREDENTIALS', 'The private key or its passphrase is not valid', { cause: parsed });
  }
  const key = {
    id: randomUUID(),
    label,
    privateKey: `${privateKey}\n`,
    passphrase: passphrase === '' ? null : passphrase,
  };
  return (data) => ({ ...data, keys: [...data.keys, key] });
}

export function deleteKey(id: string): VaultChange {
  return (data) => {
    const isUsed = data.hosts.some(({ authentication }) => authentication.type === 'key' && authentication.keyId === id);
    if (isUsed) throw new AppError('KEY_IN_USE', 'A host still uses this key');
    return { ...data, keys: data.keys.filter((key) => key.id !== id) };
  };
}
