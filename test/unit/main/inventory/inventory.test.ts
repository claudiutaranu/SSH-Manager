import { randomUUID } from 'node:crypto';

import ssh2 from 'ssh2';
import { describe, expect, it } from 'vitest';

import { createGroup, deleteGroup, moveHost, renameGroup } from '@main/inventory/groups.js';
import { readSavedPassword, saveHost, toInventory } from '@main/inventory/hosts.js';
import { KeyCatalog, readPublicPart } from '@main/inventory/key-catalog.js';
import { readOpenSshPublicKey } from '@main/inventory/openssh-public-key.js';
import { deleteKey, mergeKeys, saveKey } from '@main/inventory/keys.js';
import { EMPTY_VAULT_DATA, vaultDataSchema, type VaultHost } from '@main/vault/vault-schema.js';
import type { HostInput } from '@shared/host-input.js';

function buildInput(overrides: Partial<HostInput> = {}): HostInput {
  return {
    id: null,
    label: 'wms',
    hostname: '192.0.2.1',
    port: 22,
    username: 'root',
    icon: 'server',
    groupId: '',
    authentication: 'password',
    password: 'server-secret',
    keyId: '',
    ...overrides,
  };
}

describe('inventory', () => {
  it('reads a saved password only from a host that has one', () => {
    const withPassword = saveHost(buildInput())(EMPTY_VAULT_DATA);
    const withAgent = saveHost(buildInput({ authentication: 'agent' }))(EMPTY_VAULT_DATA);

    expect(readSavedPassword(withPassword, withPassword.hosts[0]?.id ?? '')).toBe('server-secret');
    expect(readSavedPassword(withAgent, withAgent.hosts[0]?.id ?? '')).toBeNull();
    expect(readSavedPassword(withPassword, randomUUID())).toBeNull();
  });

  it('never exposes passwords or private keys to the page', () => {
    const key = { id: randomUUID(), label: 'cheie', privateKey: 'PRIVATE-KEY', passphrase: 'PASSPHRASE' };
    const data = saveHost(buildInput())({ ...EMPTY_VAULT_DATA, keys: [key] });

    const visible = JSON.stringify(toInventory(data, new KeyCatalog()));

    for (const secret of ['server-secret', 'PRIVATE-KEY', 'PASSPHRASE']) expect(visible).not.toContain(secret);
  });

  it('keeps the saved password when the field is left empty', () => {
    const data = saveHost(buildInput())(EMPTY_VAULT_DATA);
    const id = data.hosts[0]?.id ?? '';

    const edited = saveHost(buildInput({ id, label: 'nou', password: '' }))(data);

    expect(edited.hosts).toMatchObject([{ id, label: 'nou', authentication: { password: 'server-secret' } }]);
  });

  it('keeps the database login when the host is edited, and never shows it to the page', () => {
    const database = {
      id: randomUUID(),
      engine: 'mysql' as const,
      database: '',
      hostname: '127.0.0.1',
      port: 3306,
      username: 'app',
      password: 'database-secret',
      allowsChanges: false,
    };
    const saved = saveHost(buildInput())(EMPTY_VAULT_DATA);
    const data = { ...saved, hosts: saved.hosts.map((host) => ({ ...host, databases: [database] })) };

    const edited = saveHost(buildInput({ id: data.hosts[0]?.id ?? null, label: 'nou' }))(data);

    expect(edited.hosts).toMatchObject([{ label: 'nou', databases: [database] }]);
    expect(JSON.stringify(toInventory(edited, new KeyCatalog()))).not.toContain('database-secret');
  });

  it('keeps the only database of a host from before it could have several, and takes it for MySQL', () => {
    const old = { hostname: '127.0.0.1', port: 3306, username: 'app', password: 'secret' };
    const saved = saveHost(buildInput())(EMPTY_VAULT_DATA);

    const parse = (database: unknown): VaultHost | undefined =>
      vaultDataSchema.parse({
        ...saved,
        hosts: saved.hosts.map((host) => ({ ...host, database })),
      }).hosts[0];

    const host = parse(old);
    expect(host?.databases).toEqual([{ ...old, id: host?.id, engine: 'mysql', database: '', allowsChanges: false }]);
    expect(parse(old)).toEqual(host);
    expect(parse(null)?.databases).toEqual([]);
  });

  it('keeps the hosts of a deleted group', () => {
    const group = { id: randomUUID(), label: 'Producție' };
    const data = saveHost(buildInput({ groupId: group.id }))(createGroup(group)(EMPTY_VAULT_DATA));

    const remaining = deleteGroup(group.id)(data);

    expect(toInventory(data, new KeyCatalog()).hosts[0]?.groupId).toBe(group.id);
    expect(remaining).toMatchObject({ folders: [], hosts: [{ label: 'wms', folderId: null }] });
    expect(vaultDataSchema.safeParse(remaining).success).toBe(true);
  });

  it('moves a host into a group and back out', () => {
    const group = { id: randomUUID(), label: 'Producție' };
    const data = saveHost(buildInput())(createGroup(group)(EMPTY_VAULT_DATA));
    const hostId = data.hosts[0]?.id ?? '';

    const moved = moveHost(hostId, group.id)(data);

    expect(moved.hosts[0]?.folderId).toBe(group.id);
    expect(moveHost(hostId, null)(moved)).toEqual(data);
  });

  it('refuses two groups with the same name', () => {
    const [first, second] = [
      { id: randomUUID(), label: 'Producție' },
      { id: randomUUID(), label: 'Clienți' },
    ];
    const data = createGroup(second)(createGroup(first)(EMPTY_VAULT_DATA));

    expect(() => createGroup({ id: randomUUID(), label: 'producție' })(data)).toThrow('already exists');
    expect(() => renameGroup({ ...second, label: 'PRODUCȚIE' })(data)).toThrow('already exists');
  });

  it('opens vaults saved before hosts had icons', () => {
    const data = saveHost(buildInput())(EMPTY_VAULT_DATA);
    const oldData: unknown = JSON.parse(
      JSON.stringify(data, (name, value: unknown) => (name === 'icon' ? undefined : value)),
    );

    expect(vaultDataSchema.parse(oldData)).toEqual(data);
  });

  it('refuses to delete a key that a host uses', () => {
    const keyId = randomUUID();
    const key = { id: keyId, label: 'cheie', privateKey: 'x', passphrase: null };
    const data = saveHost(buildInput({ authentication: 'key', keyId }))({ ...EMPTY_VAULT_DATA, keys: [key] });

    expect(() => deleteKey(keyId)(data)).toThrow('A host still uses this key');
  });

  it('refuses text that is not a private key', () => {
    expect(() => saveKey(randomUUID(), { label: 'x', privateKey: 'not a key', passphrase: '' })).toThrow('not valid');
  });

  it('recognizes copies of a key and merges them without breaking hosts', () => {
    const { private: privateKey } = ssh2.utils.generateKeyPairSync('ed25519');
    const [keptId, copyId] = [randomUUID(), randomUUID()];
    const withKeys = [keptId, copyId].reduce(
      (data, id) => saveKey(id, { label: 'Hetzner', privateKey: privateKey.trim(), passphrase: '' })(data),
      EMPTY_VAULT_DATA,
    );
    const data = saveHost(buildInput({ authentication: 'key', keyId: copyId }))(withKeys);
    const [kept, copy] = toInventory(data, new KeyCatalog()).keys;

    const merged = mergeKeys(keptId, new Set([copyId]))(data);

    expect(kept?.type).toBe('ssh-ed25519');
    expect(copy?.fingerprint).toBe(kept?.fingerprint);
    expect(merged.keys.map(({ id }) => id)).toEqual([keptId]);
    expect(merged.hosts[0]?.authentication).toEqual({ type: 'key', keyId: keptId });
  });
});

describe('readOpenSshPublicKey', () => {
  it.each(['ed25519', 'rsa', 'ecdsa'] as const)('reads a locked %s key without its passphrase', (type) => {
    const passphrase = 'test-passphrase';
    const options = { passphrase, cipher: 'aes256-ctr', rounds: 1 };
    const pair =
      type === 'ed25519'
        ? ssh2.utils.generateKeyPairSync(type, options)
        : ssh2.utils.generateKeyPairSync(type, { ...options, bits: type === 'rsa' ? 2048 : 256 });

    const known = readOpenSshPublicKey(pair.private);

    const { type: actualType, publicKey } = readPublicPart({ privateKey: pair.private, passphrase });
    expect(`${known?.type ?? ''} ${known?.bytes.toString('base64') ?? ''}`).toBe(publicKey);
    expect(known?.type).toBe(actualType);
  });

  it('leaves other formats and damaged keys to the full reader', () => {
    const { private: privateKey } = ssh2.utils.generateKeyPairSync('ed25519');
    const [first = '', second = ''] = privateKey.split('\n');
    const last = '-----END OPENSSH PRIVATE KEY-----';

    expect(readOpenSshPublicKey('-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----')).toBeNull();
    expect(readOpenSshPublicKey([first, second.slice(0, 40), last].join('\n'))).toBeNull();
  });
});
