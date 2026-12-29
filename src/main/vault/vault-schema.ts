import { z } from 'zod';

import { databaseEngineSchema } from '@shared/database.js';
import { DEFAULT_HOST_ICON, HOST_ICONS } from '@shared/host-icons.js';

export const VAULT_FORMAT = 'ssh-manager-vault';
export const VAULT_VERSION = 1;

const MEBIBYTE = 1024 * 1024;

/**
 * The file is untrusted until decrypted. The lower bounds stop weak settings from being
 * accepted; the upper bounds stop an edited file from exhausting memory at unlock.
 */
export const KDF_LIMITS = {
  minOperations: 2,
  maxOperations: 10,
  minMemoryBytes: 64 * MEBIBYTE,
  maxMemoryBytes: 1024 * MEBIBYTE,
} as const;

export const sealedBoxSchema = z.strictObject({ nonce: z.base64(), ciphertext: z.base64() });

export const kdfSchema = z.strictObject({
  algorithm: z.literal('argon2id13'),
  operations: z.int().min(KDF_LIMITS.minOperations).max(KDF_LIMITS.maxOperations),
  memoryBytes: z.int().min(KDF_LIMITS.minMemoryBytes).max(KDF_LIMITS.maxMemoryBytes),
  salt: z.base64(),
});

export const vaultFileSchema = z.strictObject({
  format: z.literal(VAULT_FORMAT),
  version: z.literal(VAULT_VERSION),
  vaultId: z.uuid(),
  revision: z.int().positive(),
  passwordSlot: z.strictObject({ kdf: kdfSchema, box: sealedBoxSchema }),
  recoverySlot: z.strictObject({ box: sealedBoxSchema }),
  payload: sealedBoxSchema,
});

/** A leading "-" would let a stored value be parsed by ssh as a command-line option. */
const sshArgumentSchema = z
  .string()
  .max(255)
  .regex(/^[^\s\p{Cc}-][^\s\p{Cc}]*$/u, 'Must not be empty, start with "-" or contain whitespace');

const portSchema = z.int().min(1).max(65_535);

const labelSchema = z.string().trim().min(1).max(200);

const authenticationSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('agent') }),
  z.strictObject({ type: z.literal('password'), password: z.string().min(1) }),
  z.strictObject({ type: z.literal('key'), keyId: z.uuid() }),
]);

/** Shown as "groups". The stored name stays, so existing vaults keep opening. */
const folderSchema = z.strictObject({ id: z.uuid(), label: labelSchema });

const sshKeySchema = z.strictObject({
  id: z.uuid(),
  label: labelSchema,
  privateKey: z.string().min(1),
  passphrase: z.string().nullable(),
});

/** For a database that this host can reach. Saved here, so its password is as safe as the others. */
const storedDatabaseLoginSchema = z.strictObject({
  id: z.uuid(),
  // Logins saved while only MySQL was known have neither of these two.
  engine: databaseEngineSchema.default('mysql'),
  database: z.string().default(''),
  hostname: z.string().min(1),
  port: portSchema,
  username: z.string(),
  password: z.string(),
  // Nobody has allowed it for the logins saved before it was possible.
  allowsChanges: z.boolean().default(false),
});

export const hostSchema = z.strictObject({
  id: z.uuid(),
  label: labelSchema,
  // Vaults saved before icons existed have no value here.
  icon: z.enum(HOST_ICONS).default(DEFAULT_HOST_ICON),
  hostname: sshArgumentSchema,
  port: portSchema,
  username: sshArgumentSchema,
  folderId: z.uuid().nullable(),
  authentication: authenticationSchema,
  // Vaults saved before databases existed have no value here.
  databases: z.array(storedDatabaseLoginSchema).default([]),
});

/** A host could have only one database at first. It takes the id of its host, so it is always the same. */
function listOnlyDatabase(host: unknown): unknown {
  if (typeof host !== 'object' || host === null || !('database' in host)) return host;
  const { database, ...others } = host;
  const id = 'id' in others ? others.id : null;
  return { ...others, databases: typeof database === 'object' && database !== null ? [{ id, ...database }] : [] };
}

/** Server identity accepted by the user. Kept in the vault so nobody can swap it on disk. */
const knownHostSchema = z.strictObject({
  hostname: sshArgumentSchema,
  port: portSchema,
  publicKey: z.base64().min(1),
});

export const vaultDataSchema = z
  .strictObject({
    folders: z.array(folderSchema),
    keys: z.array(sshKeySchema),
    hosts: z.array(z.preprocess(listOnlyDatabase, hostSchema)),
    knownHosts: z.array(knownHostSchema),
  })
  .superRefine((data, context) => {
    const folderIds = new Set(data.folders.map((folder) => folder.id));
    const keyIds = new Set(data.keys.map((key) => key.id));
    const allIds = [...data.folders, ...data.keys, ...data.hosts].map((item) => item.id);

    if (new Set(allIds).size !== allIds.length) {
      context.addIssue({ code: 'custom', message: 'Duplicate id' });
    }
    for (const host of data.hosts) {
      if (host.folderId !== null && !folderIds.has(host.folderId)) {
        context.addIssue({ code: 'custom', message: `Host ${host.id} references a missing folder` });
      }
      if (host.authentication.type === 'key' && !keyIds.has(host.authentication.keyId)) {
        context.addIssue({ code: 'custom', message: `Host ${host.id} references a missing key` });
      }
    }
  });

export type SealedBox = z.infer<typeof sealedBoxSchema>;
export type KdfSettings = z.infer<typeof kdfSchema>;
export type VaultFile = z.infer<typeof vaultFileSchema>;
export type VaultData = z.infer<typeof vaultDataSchema>;
export type DatabaseLogin = z.infer<typeof storedDatabaseLoginSchema>;
export type VaultHost = VaultData['hosts'][number];
export type KnownHost = VaultData['knownHosts'][number];

export const EMPTY_VAULT_DATA: VaultData = { folders: [], keys: [], hosts: [], knownHosts: [] };
