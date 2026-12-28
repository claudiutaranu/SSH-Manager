import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import ssh2 from 'ssh2';
import { describe, expect, it, onTestFinished } from 'vitest';

import { applyImport } from '@main/import/apply-import.js';
import { previewImport } from '@main/import/preview-import.js';
import type { ImportSource } from '@main/import/import-source.js';
import { readTermiusExport } from '@main/import/read-export.js';
import { KeyCatalog } from '@main/inventory/key-catalog.js';
import { EMPTY_VAULT_DATA, vaultDataSchema, type VaultData } from '@main/vault/vault-schema.js';
import { createChoices, resolveChoices, toSelection, type ImportChoices } from '@shared/import-selection.js';
import type { ImportPreview, ImportReport } from '@shared/ipc-contract.js';

type HostFields = {
  label: string;
  address?: string;
  username?: string;
  password?: string;
  group?: string;
  key?: string;
};

const KEY_A = ssh2.utils.generateKeyPairSync('ed25519').private;
const KEY_B = ssh2.utils.generateKeyPairSync('ed25519').private;
/** termius-export writes absolute paths from the computer where it ran. */
const ORIGINAL_ROOT = '/Volumes/TermiusBackup/out';

function buildHost({
  label,
  address = '10.0.0.1',
  username = 'root',
  password = '',
  group = '',
  key,
}: HostFields): object {
  const identityFile = key === undefined ? null : `${ORIGINAL_ROOT}/keys/${key}`;
  return {
    alias: label,
    label,
    address,
    port: 22,
    username,
    password,
    group,
    identity_file: identityFile,
    proxy: null,
  };
}

async function createExport(hosts: object[], keys: Record<string, string> = {}): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'termius-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'keys'));
  await writeFile(join(directory, 'secret'), KEY_A);
  for (const [name, content] of Object.entries(keys)) await writeFile(join(directory, 'keys', name), content);
  const keyEntries = Object.keys(keys).map((name) => ({
    label: name,
    file: `${ORIGINAL_ROOT}/keys/${name}`,
    passphrase: '',
  }));
  await writeFile(join(directory, 'export.json'), JSON.stringify({ hosts, keys: keyEntries }));
  return directory;
}

function runImport(
  source: ImportSource,
  vault: VaultData,
  change: (choices: ImportChoices, preview: ImportPreview) => ImportChoices = (choices) => choices,
): { data: VaultData; report: ImportReport } {
  const catalog = new KeyCatalog();
  const preview = previewImport(source, vault, catalog);
  const choices = change(createChoices(preview), preview);
  const result = applyImport(
    source,
    toSelection(resolveChoices(preview, choices), choices.defaultUsername),
    catalog,
  )(vault);
  return { ...result, data: vaultDataSchema.parse(result.data) };
}

describe('Termius import: preview', () => {
  it('shows no passwords or private keys', async () => {
    const source = await readTermiusExport(
      await createExport(
        [buildHost({ label: 'wms', password: 'server-secret' }), buildHost({ label: 'erp', key: 'a' })],
        { a: KEY_A },
      ),
    );

    const visible = JSON.stringify(previewImport(source, EMPTY_VAULT_DATA, new KeyCatalog()));

    expect(visible).not.toContain('server-secret');
    expect(visible).not.toContain('PRIVATE KEY');
  });

  it('tells copies from hosts that only share a server', async () => {
    const source = await readTermiusExport(
      await createExport([
        buildHost({ label: 'wms', password: 'one' }),
        buildHost({ label: 'wms copy', password: 'one' }),
        buildHost({ label: 'wms other', password: 'two' }),
      ]),
    );

    const { hosts } = previewImport(source, EMPTY_VAULT_DATA, new KeyCatalog());

    expect(hosts.map(({ status, note }) => [status, note])).toEqual([
      ['new', ''],
      ['duplicate', 'Identical to wms'],
      ['new', 'Same server as wms, with a different login'],
    ]);
  });

  it('marks hosts that cannot work, including a key path outside the export', async () => {
    const escape = { ...buildHost({ label: 'escape' }), identity_file: '../secret' };
    const source = await readTermiusExport(
      await createExport(
        [
          buildHost({ label: 'lost', key: 'gone' }),
          buildHost({ label: 'broken', key: 'bad' }),
          buildHost({ label: 'option', address: '-oProxyCommand=x' }),
          escape,
        ],
        { bad: 'not a key' },
      ),
    );

    const { hosts } = previewImport(source, EMPTY_VAULT_DATA, new KeyCatalog());

    expect(hosts.map(({ status }) => status)).toEqual(['unusable', 'unusable', 'unusable', 'unusable']);
  });
});

describe('Termius import: apply', () => {
  it('stores copies of a key once and points every host to it', async () => {
    const hosts = [
      buildHost({ label: 'wms', key: 'a' }),
      buildHost({ label: 'erp', address: '10.0.0.2', key: 'a-copy' }),
    ];
    const source = await readTermiusExport(
      await createExport(hosts, { a: KEY_A, 'a-copy': `${KEY_A}\n`, unused: KEY_B }),
    );

    const { data, report } = runImport(source, EMPTY_VAULT_DATA);

    expect(report).toEqual({ hosts: 2, keys: 1, groups: 0 });
    expect(data.keys.map(({ label }) => label)).toEqual(['a']);
    const expected = { type: 'key', keyId: data.keys[0]?.id };
    expect(data.hosts.map(({ authentication }) => authentication)).toEqual([expected, expected]);
  });

  it('never turns a host with an unreadable key into one that logs in another way', () => {
    const host = {
      id: 'h',
      label: 'web',
      hostname: 'a.example',
      port: 22,
      username: 'root',
      group: '',
      hasProxy: false,
    };
    const source: ImportSource = { hosts: [{ ...host, password: 'typed-once', keyId: 'lost' }], keys: [] };
    const selection = { hostIds: ['h'], keyIds: [], groups: [], defaultUsername: '' };

    const add = () => applyImport(source, selection, new KeyCatalog())(EMPTY_VAULT_DATA);

    expect(add).toThrow(expect.objectContaining({ code: 'IMPORT_INVALID' }));
  });

  it('imports only what is selected', async () => {
    const hosts = [
      buildHost({ label: 'wms', password: 'x', group: 'Production' }),
      buildHost({ label: 'erp', address: '10.0.0.2', password: 'x', group: 'Office' }),
      buildHost({ label: 'old', address: '10.0.0.3', key: 'a' }),
    ];
    const source = await readTermiusExport(await createExport(hosts, { a: KEY_A, b: KEY_B }));

    const { data, report } = runImport(source, EMPTY_VAULT_DATA, (choices, { keys }) => ({
      ...choices,
      hostIds: new Set(['host-0', 'host-1']),
      keyIds: new Set(keys.filter(({ label }) => label === 'b').map(({ id }) => id)),
      excludedGroups: new Set(['Office']),
    }));

    expect(report).toEqual({ hosts: 2, keys: 1, groups: 1 });
    expect(data.keys.map(({ label }) => label)).toEqual(['b']);
    expect(data.folders.map(({ label }) => label)).toEqual(['Production']);
    expect(data.hosts.map(({ label, folderId }) => [label, folderId !== null])).toEqual([
      ['wms', true],
      ['erp', false],
    ]);
  });

  it('selects nothing the second time', async () => {
    const hosts = [
      buildHost({ label: 'wms', key: 'a', group: 'Production' }),
      buildHost({ label: 'erp', password: 'x' }),
    ];
    const source = await readTermiusExport(await createExport(hosts, { a: KEY_A }));
    const first = runImport(source, EMPTY_VAULT_DATA);

    const second = runImport(source, first.data);

    expect(second).toEqual({ data: first.data, report: { hosts: 0, keys: 0, groups: 0 } });
  });

  it('imports hosts without a username only after one is given', async () => {
    const source = await readTermiusExport(
      await createExport([buildHost({ label: 'wms', username: '', password: 'x' })]),
    );

    const without = runImport(source, EMPTY_VAULT_DATA);
    const withUsername = runImport(source, EMPTY_VAULT_DATA, (choices) => ({ ...choices, defaultUsername: 'root' }));

    expect(without.report.hosts).toBe(0);
    expect(withUsername.data.hosts[0]?.username).toBe('root');
  });
});

describe('Termius import: reading', () => {
  it('finds the export when its parent folder is chosen', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'termius-parent-'));
    onTestFinished(() => rm(parent, { recursive: true, force: true }));
    await mkdir(join(parent, 'out'));
    await writeFile(
      join(parent, 'out', 'export.json'),
      JSON.stringify({ hosts: [buildHost({ label: 'wms' })], keys: [] }),
    );

    expect((await readTermiusExport(parent)).hosts).toHaveLength(1);
  });

  it.each([
    ['is damaged', '{"password": "super-secret"'],
    [
      'has no passwords',
      JSON.stringify({ hosts: [buildHost({ label: 'super-secret', password: '<omitted>' })], keys: [] }),
    ],
  ])('refuses an export that %s without quoting it', async (_case, content) => {
    const directory = await createExport([]);
    await writeFile(join(directory, 'export.json'), content);

    const failure: unknown = await readTermiusExport(directory).catch((error: unknown) => error);

    expect(failure).toMatchObject({ code: 'IMPORT_INVALID' });
    expect(String(failure)).not.toContain('super-secret');
  });
});
