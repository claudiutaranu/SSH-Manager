import { randomUUID } from 'node:crypto';

import { z } from 'zod';

import { HOST_ICONS } from '@shared/host-icons.js';
import type { ShareSelection } from '@shared/ipc-contract.js';
import { AppError } from '../app-error.js';
import type { ImportSource } from '../import/import-source.js';
import { readPublicPart } from '../inventory/key-catalog.js';
import { DEFAULT_KDF_COST, type VaultCrypto } from '../vault/vault-crypto.js';
import { KDF_LIMITS, kdfSchema, sealedBoxSchema, type KdfSettings, type VaultData } from '../vault/vault-schema.js';

const SHARE_FORMAT = 'ssh-manager-share';
const SHARE_VERSION = 1;
const MAX_TEXT = 100_000;

const shareFileSchema = z.strictObject({
  format: z.literal(SHARE_FORMAT),
  version: z.literal(SHARE_VERSION),
  id: z.uuid(),
  // The app writes nothing stronger, and a file asking for more would keep the whole app waiting.
  kdf: kdfSchema.extend({
    operations: z.int().min(KDF_LIMITS.minOperations).max(DEFAULT_KDF_COST.operations),
    memoryBytes: z.int().min(KDF_LIMITS.minMemoryBytes).max(DEFAULT_KDF_COST.memoryBytes),
  }),
  box: sealedBoxSchema,
});

const text = z.string().max(MAX_TEXT);
const contentSchema = z.strictObject({
  keys: z.array(z.strictObject({ id: text, label: text, privateKey: text, passphrase: text.nullable() })),
  hosts: z.array(
    z.strictObject({
      label: text,
      icon: z.enum(HOST_ICONS),
      hostname: text,
      port: z.int().min(1).max(65_535),
      username: text,
      group: text,
      password: text,
      /** Null when the host uses no key, or keys were left out. */
      keyId: text.nullable(),
    }),
  ),
});
type ShareContent = z.infer<typeof contentSchema>;

function contextOf(id: string, kdf: KdfSettings): string {
  return [SHARE_FORMAT, SHARE_VERSION, id, kdf.algorithm, kdf.operations, kdf.memoryBytes, kdf.salt].join('|');
}

function selectContent(vault: VaultData, { hostIds, includesSecrets }: ShareSelection): ShareContent {
  const groups = new Map(vault.folders.map(({ id, label }) => [id, label]));
  const hosts = vault.hosts.filter(({ id }) => hostIds.includes(id));
  const usedKeys = new Set(
    hosts.flatMap(({ authentication }) => (authentication.type === 'key' ? [authentication.keyId] : [])),
  );
  const keys = includesSecrets ? vault.keys.filter(({ id }) => usedKeys.has(id)) : [];
  return {
    keys: keys.map(({ id, label, privateKey, passphrase }) => ({ id, label, privateKey, passphrase })),
    hosts: hosts.map(({ label, icon, hostname, port, username, folderId, authentication }) => ({
      label,
      icon,
      hostname,
      port,
      username,
      group: groups.get(folderId ?? '') ?? '',
      password: includesSecrets && authentication.type === 'password' ? authentication.password : '',
      keyId: includesSecrets && authentication.type === 'key' ? authentication.keyId : null,
    })),
  };
}

/** Encrypts the chosen hosts with a password of their own, the same way as the vault. */
export function createShareFile(crypto: VaultCrypto, vault: VaultData, selection: ShareSelection): string {
  const id = randomUUID();
  const kdf = crypto.createKdfSettings(DEFAULT_KDF_COST);
  const key = crypto.derivePasswordKey(selection.password, kdf);
  const plaintext = new TextEncoder().encode(JSON.stringify(selectContent(vault, selection)));
  const box = crypto.seal(plaintext, { key, associatedData: contextOf(id, kdf) });
  crypto.wipe(plaintext);
  crypto.wipe(key);
  return JSON.stringify({ format: SHARE_FORMAT, version: SHARE_VERSION, id, kdf, box }, null, 2);
}

function parseShareFile(content: string): z.infer<typeof shareFileSchema> {
  try {
    return shareFileSchema.parse(JSON.parse(content));
  } catch (error) {
    throw new AppError('SHARE_INVALID', 'Not a file made by this app', { cause: error });
  }
}

/** Opens a shared file into the same form as any other import, so the user chooses what to keep. */
export function openShareFile(crypto: VaultCrypto, content: string, password: string): ImportSource {
  const { id, kdf, box } = parseShareFile(content);
  const key = crypto.derivePasswordKey(password, kdf);
  const plaintext = crypto.open(box, { key, associatedData: contextOf(id, kdf) });
  crypto.wipe(key);
  if (!plaintext) throw new AppError('SHARE_WRONG_PASSWORD', 'Wrong password, or the file was changed');
  const parsed = contentSchema.safeParse(JSON.parse(new TextDecoder().decode(plaintext)));
  crypto.wipe(plaintext);
  // The Zod error is left out on purpose: it can quote passwords.
  if (!parsed.success) throw new AppError('SHARE_INVALID', 'The contents have an unknown shape');
  const { hosts, keys } = parsed.data;
  return {
    hosts: hosts.map((host, index) => ({ ...host, id: `host-${index}`, hasProxy: false })),
    keys: keys.map((shared) => ({ ...shared, ...readPublicPart(shared) })),
  };
}
