import { randomUUID } from 'node:crypto';

import { DEFAULT_HOST_ICON } from '@shared/host-icons.js';
import type { ImportReport, ImportSelection } from '@shared/ipc-contract.js';

import { AppError } from '../app-error.js';
import { ensureGroup } from '../inventory/groups.js';
import type { KeyCatalog } from '../inventory/key-catalog.js';
import type { VaultData, VaultHost } from '../vault/vault-schema.js';
import type { ExportedHost, ExportedKey, ImportSource } from './import-source.js';

type SavedKeyIds = ReadonlyMap<string, string>;

/** Adds each key once: copies are recognized by their fingerprint, whatever their name. */
function addKeys(data: VaultData, chosen: readonly ExportedKey[], catalog: KeyCatalog) {
  const savedIds = new Map(data.keys.map((key) => [catalog.describe(key).fingerprint, key.id]));
  const added: VaultData['keys'] = [];
  for (const { label, privateKey, passphrase, fingerprint } of chosen) {
    if (fingerprint === '' || savedIds.has(fingerprint)) continue;
    const id = randomUUID();
    savedIds.set(fingerprint, id);
    added.push({ id, label, privateKey, passphrase });
  }
  return { data: { ...data, keys: [...data.keys, ...added] }, savedIds };
}

function toAuthentication(
  host: ExportedHost,
  key: ExportedKey | undefined,
  savedIds: SavedKeyIds,
): VaultHost['authentication'] {
  if (host.keyId === null) {
    return host.password === '' ? { type: 'agent' } : { type: 'password', password: host.password };
  }
  const keyId = key && savedIds.get(key.fingerprint);
  // Never fall back to another way of logging in when the key is missing.
  if (keyId === undefined) throw new AppError('IMPORT_INVALID', `The key of ${host.label} cannot be read`);
  return { type: 'key', keyId };
}

/** Everything is added in one change: if one host is not valid, the vault stays as it was. */
export function applyImport(
  source: ImportSource,
  selection: ImportSelection,
  catalog: KeyCatalog,
): (original: VaultData) => { data: VaultData; report: ImportReport } {
  const hostIds = new Set(selection.hostIds);
  const groups = new Set(selection.groups);
  const hosts = source.hosts.filter(({ id }) => hostIds.has(id));
  const keyIds = new Set([...selection.keyIds, ...hosts.map(({ keyId }) => keyId)]);
  const keysById = new Map(source.keys.map((key) => [key.id, key]));
  // Keys the user chose come first, so the name they picked is the one that is kept.
  const chosenKeys = [...selection.keyIds, ...keyIds].flatMap((id) => keysById.get(id ?? '') ?? []);

  return (original) => {
    const withKeys = addKeys(original, chosenKeys, catalog);
    const data = hosts.reduce((current, host) => {
      const { data: withGroup, folderId } = ensureGroup(current, groups.has(host.group) ? host.group : '');
      const added: VaultHost = {
        id: randomUUID(),
        label: host.label,
        icon: host.icon ?? DEFAULT_HOST_ICON,
        hostname: host.hostname,
        port: host.port,
        username: host.username || selection.defaultUsername,
        folderId,
        authentication: toAuthentication(host, keysById.get(host.keyId ?? ''), withKeys.savedIds),
        databases: [],
      };
      return { ...withGroup, hosts: [...withGroup.hosts, added] };
    }, withKeys.data);
    const report = {
      hosts: hosts.length,
      keys: data.keys.length - original.keys.length,
      groups: data.folders.length - original.folders.length,
    };
    return { data, report };
  };
}
