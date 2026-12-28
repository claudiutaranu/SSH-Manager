import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { onTestFinished } from 'vitest';

import { createVault } from '@main/vault/create-vault-service.js';
import {
  KDF_LIMITS,
  vaultFileSchema,
  type VaultData,
  type VaultFile,
  type VaultHost,
} from '@main/vault/vault-schema.js';
import type { VaultService } from '@main/vault/vault-service.js';

export const PASSWORD = 'parola-master-lungă';
export const NEW_PASSWORD = 'alta-parola-master';

const FAST_KDF = { operations: KDF_LIMITS.minOperations, memoryBytes: KDF_LIMITS.minMemoryBytes };

export function buildHost(overrides: Partial<VaultHost> = {}): VaultHost {
  return {
    id: randomUUID(),
    label: 'wms-prod',
    icon: 'server',
    hostname: '192.0.2.10',
    port: 22,
    username: 'deploy',
    folderId: null,
    authentication: { type: 'password', password: 'server-secret' },
    databases: [],
    ...overrides,
  };
}

export function addHost(host: VaultHost): (data: VaultData) => VaultData {
  return (data) => ({ ...data, hosts: [...data.hosts, host] });
}

export type VaultSandbox = {
  directory: string;
  open: () => Promise<VaultService>;
  readRaw: () => Promise<string>;
  tamper: (change: (file: VaultFile) => object) => Promise<void>;
  writeRaw: (text: string) => Promise<void>;
  listBackups: () => Promise<string[]>;
};

export async function createSandbox(maxBackups = 5): Promise<VaultSandbox> {
  const directory = await mkdtemp(join(tmpdir(), 'vault-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, 'main.vault.json');
  const backupDirectory = join(directory, 'backups');
  const readRaw = (): Promise<string> => readFile(filePath, 'utf8');

  return {
    directory,
    readRaw,
    open: async () => (await createVault({ filePath, backupDirectory, maxBackups }, FAST_KDF)).vault,
    writeRaw: (text) => writeFile(filePath, text),
    tamper: async (change) => {
      const file = vaultFileSchema.parse(JSON.parse(await readRaw()));
      await writeFile(filePath, JSON.stringify(change(file)));
    },
    listBackups: async () => (await readdir(backupDirectory)).sort().reverse(),
  };
}
