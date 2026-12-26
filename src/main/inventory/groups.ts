import { randomUUID } from 'node:crypto';

import type { VaultData } from '../vault/vault-schema.js';
import { AppError } from '../app/app-error.js';
import type { VaultChange } from './hosts.js';

type Group = VaultData['folders'][number];

function findByLabel({ folders }: VaultData, label: string): Group | undefined {
  return folders.find((group) => group.label.toLowerCase() === label.toLowerCase());
}

function assertExists({ folders }: VaultData, id: string): void {
  if (!folders.some((group) => group.id === id)) throw new AppError('GROUP_NOT_FOUND', 'The group no longer exists');
}

export function createGroup(group: Group): VaultChange {
  return (data) => {
    if (findByLabel(data, group.label)) throw new AppError('GROUP_EXISTS', 'A group with this name already exists');
    return { ...data, folders: [...data.folders, group] };
  };
}

export function renameGroup({ id, label }: Group): VaultChange {
  return (data) => {
    assertExists(data, id);
    const sameLabel = findByLabel(data, label);
    if (sameLabel && sameLabel.id !== id) throw new AppError('GROUP_EXISTS', 'A group with this name already exists');
    return { ...data, folders: data.folders.map((group) => (group.id === id ? { id, label } : group)) };
  };
}

/** Its hosts are kept, without a group. */
export function deleteGroup(id: string): VaultChange {
  return (data) => ({
    ...data,
    folders: data.folders.filter((group) => group.id !== id),
    hosts: data.hosts.map((host) => (host.folderId === id ? { ...host, folderId: null } : host)),
  });
}

export function moveHost(hostId: string, groupId: string | null): VaultChange {
  return (data) => {
    if (groupId !== null) assertExists(data, groupId);
    return { ...data, hosts: data.hosts.map((host) => (host.id === hostId ? { ...host, folderId: groupId } : host)) };
  };
}

/** For imports: reuses a group with the same name, or adds it. */
export function ensureGroup(data: VaultData, label: string): { data: VaultData; folderId: string | null } {
  if (label === '') return { data, folderId: null };
  const existing = findByLabel(data, label);
  if (existing) return { data, folderId: existing.id };
  const group = { id: randomUUID(), label };
  return { data: { ...data, folders: [...data.folders, group] }, folderId: group.id };
}
