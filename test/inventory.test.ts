import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { deleteHost, deleteKey, saveHost, saveKey, toInventory } from '../src/main/app/inventory.js';
import { EMPTY_VAULT_DATA, vaultDataSchema } from '../src/main/vault/vault-schema.js';
import type { HostInput } from '../src/shared/host-input.js';

function buildInput(overrides: Partial<HostInput> = {}): HostInput {
  return {
    id: null, label: 'wms', hostname: '192.0.2.1', port: 22, username: 'root', folder: 'Producție',
    authentication: 'password', password: 'server-secret', keyId: '', ...overrides,
  };
}

describe('inventory', () => {
  it('never exposes passwords or private keys to the page', () => {
    const key = { id: randomUUID(), label: 'cheie', privateKey: 'PRIVATE-KEY', passphrase: 'PASSPHRASE' };
    const data = saveHost(buildInput())({ ...EMPTY_VAULT_DATA, keys: [key] });

    const visible = JSON.stringify(toInventory(data));

    for (const secret of ['server-secret', 'PRIVATE-KEY', 'PASSPHRASE']) expect(visible).not.toContain(secret);
  });

  it('keeps the saved password when the field is left empty', () => {
    const data = saveHost(buildInput())(EMPTY_VAULT_DATA);
    const id = data.hosts[0]?.id ?? '';

    const edited = saveHost(buildInput({ id, label: 'nou', password: '' }))(data);

    expect(edited.hosts).toMatchObject([{ id, label: 'nou', authentication: { password: 'server-secret' } }]);
  });

  it('reuses a folder and removes it with its last host', () => {
    const one = saveHost(buildInput())(EMPTY_VAULT_DATA);
    const two = saveHost(buildInput({ folder: 'producție' }))(one);
    const empty = two.hosts.reduce((data, host) => deleteHost(host.id)(data), two);

    expect(two.folders).toHaveLength(1);
    expect(vaultDataSchema.safeParse(two).success).toBe(true);
    expect(empty).toEqual(EMPTY_VAULT_DATA);
  });

  it('refuses to delete a key that a host uses', () => {
    const keyId = randomUUID();
    const key = { id: keyId, label: 'cheie', privateKey: 'x', passphrase: null };
    const data = saveHost(buildInput({ authentication: 'key', keyId }))({ ...EMPTY_VAULT_DATA, keys: [key] });

    expect(() => deleteKey(keyId)(data)).toThrow('A host still uses this key');
  });

  it('refuses text that is not a private key', () => {
    expect(() => saveKey({ label: 'x', privateKey: 'not a key', passphrase: '' })).toThrow('not valid');
  });
});
