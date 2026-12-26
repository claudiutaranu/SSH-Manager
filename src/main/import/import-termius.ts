import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { parse } from 'csv-parse/sync';
import { z } from 'zod';

import type { ImportReport } from '../../shared/ipc-contract.js';
import { AppError } from '../app/app-error.js';
import { ensureFolder } from '../app/inventory.js';
import { vaultDataSchema, type VaultData, type VaultHost } from '../vault/vault-schema.js';

const KEY_DIRECTORIES = ['keys', 'keys-unlinked'] as const;

/** Columns written to clean/hosts.csv by termius-select.py. */
const rowSchema = z.object({
  Alias: z.string(),
  Hostname: z.string(),
  Port: z.coerce.number(),
  Username: z.string(),
  Password: z.string(),
  KeyFile: z.string(),
  KeyPassphrase: z.string(),
  Folder: z.string(),
});

type Row = z.infer<typeof rowSchema>;
export type ImportSource = { row: Row; privateKey: string | null };

async function readKey(directory: string, keyFile: string): Promise<string | null> {
  if (keyFile === '') return null;
  for (const keyDirectory of KEY_DIRECTORIES) {
    try {
      // basename keeps an edited CSV from reading files outside the chosen folder.
      return await readFile(join(directory, keyDirectory, basename(keyFile)), 'utf8');
    } catch {
      continue;
    }
  }
  return null;
}

export async function readTermiusFolder(directory: string): Promise<ImportSource[]> {
  let rows: Row[];
  try {
    const text = await readFile(join(directory, 'hosts.csv'), 'utf8');
    rows = z.array(rowSchema).min(1).parse(parse(text, { columns: true, bom: true, skip_empty_lines: true }));
  } catch (error) {
    // The original error is dropped on purpose: it can quote rows that contain passwords.
    throw new AppError('IMPORT_INVALID', `No usable hosts.csv in the chosen folder (${error instanceof Error ? error.name : 'unknown'})`);
  }
  return Promise.all(rows.map(async (row) => ({ row, privateKey: await readKey(directory, row.KeyFile) })));
}

function ensureKey(data: VaultData, { row, privateKey }: ImportSource): { data: VaultData; keyId: string | null } {
  if (privateKey === null) return { data, keyId: null };
  const existing = data.keys.find((key) => key.privateKey === privateKey);
  if (existing) return { data, keyId: existing.id };
  const key = {
    id: randomUUID(),
    label: basename(row.KeyFile),
    privateKey,
    passphrase: row.KeyPassphrase === '' ? null : row.KeyPassphrase,
  };
  return { data: { ...data, keys: [...data.keys, key] }, keyId: key.id };
}

function toAuthentication(row: Row, keyId: string | null): VaultHost['authentication'] | null {
  if (keyId !== null) return { type: 'key', keyId };
  // A missing key file must not silently turn into a different way of logging in.
  if (row.KeyFile !== '') return null;
  return row.Password === '' ? { type: 'agent' } : { type: 'password', password: row.Password };
}

function addSource(original: VaultData, source: ImportSource): VaultData | null {
  const { row } = source;
  const isPresent = original.hosts.some(
    ({ label, hostname, port, username }) =>
      label === row.Alias && hostname === row.Hostname && port === row.Port && username === row.Username,
  );
  if (isPresent) return null;

  const withKey = ensureKey(original, source);
  const { data, folderId } = ensureFolder(withKey.data, row.Folder.trim());
  const authentication = toAuthentication(row, withKey.keyId);
  if (!authentication) return null;
  const host = {
    id: randomUUID(),
    label: row.Alias,
    hostname: row.Hostname,
    port: row.Port,
    username: row.Username,
    folderId,
    authentication,
  };
  const candidate = vaultDataSchema.safeParse({ ...data, hosts: [...data.hosts, host] });
  return candidate.success ? candidate.data : null;
}

/** Hosts that cannot be used, or are already saved, are reported instead of stopping the import. */
export function importSources(original: VaultData, sources: readonly ImportSource[]): { data: VaultData; report: ImportReport } {
  let data = original;
  const skipped: string[] = [];
  for (const source of sources) {
    const next = addSource(data, source);
    if (next) data = next;
    else skipped.push(source.row.Alias || source.row.Hostname);
  }
  return { data, report: { imported: sources.length - skipped.length, skipped } };
}
