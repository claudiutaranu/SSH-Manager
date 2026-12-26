import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

import { z } from 'zod';

import { AppError } from '../app/app-error.js';
import { readPublicPart } from '../inventory/key-catalog.js';
import type { ImportSource } from './import-source.js';

/** The part of termius-export's export.json that this app can use. */
const exportSchema = z.object({
  hosts: z.array(
    z.object({
      alias: z.string(),
      label: z.string(),
      address: z.string(),
      port: z.number(),
      username: z.string(),
      password: z.string(),
      group: z.string(),
      identity_file: z.string().nullish(),
      proxy: z.unknown(),
    }),
  ),
  keys: z.array(z.object({ label: z.string(), file: z.string().nullish(), passphrase: z.string() })),
});

const MAX_LABEL_LENGTH = 200;
const EXPORT_FILE = 'export.json';
/** The folder an export is usually made in, so choosing its parent works too. */
const USUAL_FOLDER = 'out';
const KEY_DIRECTORIES: readonly string[] = ['keys', 'keys-unlinked'];
/** Written in place of passwords when termius-export is told to leave them out. */
const OMITTED = '<omitted>';

/** Rebuilds the path inside the chosen folder, so an edited export cannot point anywhere else. */
function toKeyPath(file: string | null | undefined): string | null {
  if (!file) return null;
  const directory = basename(dirname(file));
  return KEY_DIRECTORIES.includes(directory) ? join(directory, basename(file)) : null;
}

async function readExportFile(directory: string): Promise<{ root: string; content: string }> {
  try {
    return { root: directory, content: await readFile(join(directory, EXPORT_FILE), 'utf8') };
  } catch {
    const root = join(directory, USUAL_FOLDER);
    return { root, content: await readFile(join(root, EXPORT_FILE), 'utf8') };
  }
}

async function readKeyFile(root: string, path: string | null): Promise<string> {
  if (path === null) return '';
  try {
    return await readFile(join(root, path), 'utf8');
  } catch {
    return '';
  }
}

async function parseExport(directory: string): Promise<{ root: string; data: z.infer<typeof exportSchema> }> {
  try {
    const { root, content } = await readExportFile(directory);
    const data = exportSchema.parse(JSON.parse(content));
    if (data.hosts.some(({ password }) => password === OMITTED)) throw new Error('Exported without passwords');
    return { root, data };
  } catch (error) {
    // The original error is dropped on purpose: it can quote passwords from the file.
    const reason = error instanceof Error ? error.name : 'unknown';
    throw new AppError('IMPORT_INVALID', `No usable ${EXPORT_FILE} in the chosen folder (${reason})`);
  }
}

export async function readTermiusExport(directory: string): Promise<ImportSource> {
  const { root, data } = await parseExport(directory);
  const keyIds = new Map(data.keys.map(({ file }, index) => [toKeyPath(file), `key-${index}`]));
  const keys = await Promise.all(
    data.keys.map(async ({ label, file, passphrase }, index) => {
      const secrets = { privateKey: await readKeyFile(root, toKeyPath(file)), passphrase: passphrase || null };
      return {
        id: `key-${index}`,
        label: (label.trim() || basename(file ?? 'key')).slice(0, MAX_LABEL_LENGTH),
        ...secrets,
        ...readPublicPart(secrets),
      };
    }),
  );
  const hosts = data.hosts.map((host, index) => ({
    id: `host-${index}`,
    label: (host.label || host.alias || host.address).trim().slice(0, MAX_LABEL_LENGTH),
    hostname: host.address.trim(),
    port: host.port,
    username: host.username.trim(),
    password: host.password,
    group: host.group.trim().slice(0, MAX_LABEL_LENGTH),
    // A key that cannot be found gets an unknown id, and is reported instead of being ignored.
    keyId: host.identity_file ? (keyIds.get(toKeyPath(host.identity_file)) ?? 'missing') : null,
    hasProxy: Boolean(host.proxy),
  }));
  return { hosts, keys };
}
