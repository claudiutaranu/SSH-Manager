import type { ImportHost, ImportKey, ImportPreview } from '@shared/ipc-contract.js';

import type { KeyCatalog } from '../inventory/key-catalog.js';
import { hostSchema, type VaultData } from '../vault/vault-schema.js';
import type { ExportedHost, ExportedKey, ImportSource } from './import-source.js';

type Login = { hostname: string; port: number; username: string };
type Findings = Pick<ImportHost, 'status' | 'note'>;
type SeenHost = { label: string; credential: string };

function serverOf({ hostname, port, username }: Login): string {
  return JSON.stringify([hostname.toLowerCase(), port, username]);
}

function toVaultCredential(host: VaultData['hosts'][number], fingerprints: ReadonlyMap<string, string>): string {
  const { authentication } = host;
  if (authentication.type === 'key') return `key:${fingerprints.get(authentication.keyId) ?? authentication.keyId}`;
  return authentication.type === 'password' ? `password:${authentication.password}` : 'agent';
}

function toCredential({ password }: ExportedHost, key: ExportedKey | null): string {
  if (key) return `key:${key.fingerprint}`;
  return password === '' ? 'agent' : `password:${password}`;
}

function toAuthentication({ keyId, password }: ExportedHost): ImportHost['authentication'] {
  if (keyId !== null) return 'key';
  return password === '' ? 'agent' : 'password';
}

function previewKeys({ keys, hosts }: ImportSource, savedLabels: ReadonlyMap<string, string>): ImportKey[] {
  const seen = new Map<string, string>();
  return keys.map(({ id, label, type, fingerprint }) => {
    const hostCount = hosts.filter((host) => host.keyId === id).length;
    const base = { id, label, type, hostCount };
    if (fingerprint === '') return { ...base, status: 'unusable', note: 'This key or its passphrase cannot be read' };
    const saved = savedLabels.get(fingerprint);
    if (saved !== undefined) return { ...base, status: 'present', note: `Already saved as ${saved}` };
    const twin = seen.get(fingerprint);
    if (twin !== undefined) return { ...base, status: 'duplicate', note: `Identical to ${twin}` };
    seen.set(fingerprint, label);
    return { ...base, status: 'new', note: '' };
  });
}

const addressSchema = hostSchema.pick({ label: true, hostname: true, port: true, username: true });
const PLACEHOLDER_USERNAME = 'user';

function findProblem(host: ExportedHost, key: ExportedKey | null): string | null {
  const { label, hostname, port, username, keyId } = host;
  const address = { label, hostname, port, username: username || PLACEHOLDER_USERNAME };
  if (!addressSchema.safeParse(address).success) return 'The address, port or username is not valid';
  return keyId !== null && !key?.fingerprint ? 'Its key is missing or cannot be read' : null;
}

function compareLogins(credential: string, saved: readonly SeenHost[], seen: readonly SeenHost[]): Findings {
  const present = saved.find((host) => host.credential === credential);
  if (present) return { status: 'present', note: `Already saved as ${present.label}` };
  const twin = seen.find((host) => host.credential === credential);
  if (twin) return { status: 'duplicate', note: `Identical to ${twin.label}` };
  const other = saved[0] ?? seen[0];
  return { status: 'new', note: other ? `Same server as ${other.label}, with a different login` : '' };
}

/** Finds copies and problems, so the user can decide what to import. Contains no secrets. */
export function previewImport(source: ImportSource, vault: VaultData, catalog: KeyCatalog): ImportPreview {
  const savedKeys = vault.keys.map((key) => catalog.describe(key));
  const savedFingerprints = new Map(savedKeys.map(({ id, fingerprint }) => [id, fingerprint]));
  const keys = previewKeys(source, new Map(savedKeys.map(({ fingerprint, label }) => [fingerprint, label])));
  const newKeyIds = new Set(keys.filter(({ status }) => status === 'new').map(({ id }) => id));
  const keysById = new Map(source.keys.map((key) => [key.id, key]));

  const saved = Map.groupBy(vault.hosts, serverOf);
  const seen = new Map<string, SeenHost[]>();
  const hosts = source.hosts.map((host): ImportHost => {
    const { id, label, hostname, port, username, group } = host;
    const key = keysById.get(host.keyId ?? '') ?? null;
    // Copies of a key are imported once, so every host points to the copy that is kept.
    const kept = source.keys.find(
      (candidate) => candidate.fingerprint === key?.fingerprint && newKeyIds.has(candidate.id),
    );
    const base = {
      id,
      label,
      hostname,
      port,
      username,
      group,
      authentication: toAuthentication(host),
      keyId: kept?.id ?? '',
    };

    const problem = findProblem(host, key);
    if (problem !== null) return { ...base, status: 'unusable', note: problem };

    const server = serverOf(host);
    const credential = toCredential(host, key);
    const savedHere = (saved.get(server) ?? []).map((other) => ({
      label: other.label,
      credential: toVaultCredential(other, savedFingerprints),
    }));
    const seenHere = seen.get(server) ?? [];
    seen.set(server, [...seenHere, { label, credential }]);
    const findings = compareLogins(credential, savedHere, seenHere);
    const proxyNote = host.hasProxy ? 'Used a proxy in Termius, which is not supported here' : '';
    return { ...base, status: findings.status, note: [findings.note, proxyNote].filter(Boolean).join('. ') };
  });
  return { hosts, keys };
}
