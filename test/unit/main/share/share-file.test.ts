import { randomUUID } from 'node:crypto';

import ssh2 from 'ssh2';
import { describe, expect, it } from 'vitest';

import { createShareFile, openShareFile } from '@main/share/share-file.js';
import { VaultCrypto } from '@main/vault/vault-crypto.js';
import { EMPTY_VAULT_DATA, type VaultData } from '@main/vault/vault-schema.js';
import { buildHost } from '@support/vault-fixtures.js';

const FILE_PASSWORD = 'parola-pentru-colegi';

function buildKey(label: string): VaultData['keys'][number] {
  const { private: privateKey } = ssh2.utils.generateKeyPairSync('ed25519');
  return { id: randomUUID(), label, privateKey, passphrase: null };
}

function buildVault() {
  const usedKey = buildKey('used');
  const otherKey = buildKey('other');
  const group = { id: randomUUID(), label: 'Personal' };
  const withPassword = buildHost({ label: 'wms', folderId: group.id, icon: 'database' });
  const withKey = buildHost({ label: 'web', authentication: { type: 'key', keyId: usedKey.id } });
  const secret = buildHost({ label: 'private', hostname: 'private.example' });
  const vault: VaultData = {
    ...EMPTY_VAULT_DATA,
    folders: [group],
    keys: [usedKey, otherKey],
    hosts: [withPassword, withKey, secret],
  };
  return { vault, hostIds: [withPassword.id, withKey.id] };
}

describe('sharing hosts', () => {
  it('brings only the chosen hosts and the keys they use', async () => {
    const crypto = await VaultCrypto.load();
    const { vault, hostIds } = buildVault();

    const file = createShareFile(crypto, vault, { hostIds, includesSecrets: true, password: FILE_PASSWORD });
    const { hosts, keys } = openShareFile(crypto, file, FILE_PASSWORD);

    expect(hosts.map(({ label }) => label)).toEqual(['wms', 'web']);
    expect(hosts[0]).toMatchObject({ group: 'Personal', icon: 'database', password: 'server-secret' });
    expect(keys.map(({ label }) => label)).toEqual(['used']);
    expect(hosts[1]?.keyId).toBe(keys[0]?.id);
  });

  it('contains no password or key when they were left out', async () => {
    const crypto = await VaultCrypto.load();
    const { vault, hostIds } = buildVault();

    const file = createShareFile(crypto, vault, { hostIds, includesSecrets: false, password: FILE_PASSWORD });
    const { hosts, keys } = openShareFile(crypto, file, FILE_PASSWORD);

    expect(keys).toEqual([]);
    expect(hosts.map(({ password, keyId }) => [password, keyId])).toEqual([
      ['', null],
      ['', null],
    ]);
  });

  it('shows nothing without the password, and notices changes', async () => {
    const crypto = await VaultCrypto.load();
    const { vault, hostIds } = buildVault();
    const file = createShareFile(crypto, vault, { hostIds, includesSecrets: true, password: FILE_PASSWORD });

    expect(file).not.toContain('192.0.2.10');
    expect(() => openShareFile(crypto, file, 'alta-parola-lunga')).toThrow(
      expect.objectContaining({ code: 'SHARE_WRONG_PASSWORD' }),
    );
    const altered = file.replace(/"id": "[^"]+"/, `"id": "${randomUUID()}"`);
    expect(() => openShareFile(crypto, altered, FILE_PASSWORD)).toThrow(
      expect.objectContaining({ code: 'SHARE_WRONG_PASSWORD' }),
    );
    expect(() => openShareFile(crypto, '{"hosts":[]}', FILE_PASSWORD)).toThrow(
      expect.objectContaining({ code: 'SHARE_INVALID' }),
    );
  });

  it('refuses a file that would keep the app busy for minutes', async () => {
    const crypto = await VaultCrypto.load();
    const file = createShareFile(crypto, EMPTY_VAULT_DATA, { hostIds: [], includesSecrets: false, password: 'x' });

    const slow = file.replace('"operations": 3', '"operations": 10');

    expect(slow).not.toBe(file);
    expect(() => openShareFile(crypto, slow, 'x')).toThrow(expect.objectContaining({ code: 'SHARE_INVALID' }));
  });
});
