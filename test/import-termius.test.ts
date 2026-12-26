import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, onTestFinished } from 'vitest';

import { importSources, readTermiusFolder } from '../src/main/import/import-termius.js';
import { EMPTY_VAULT_DATA } from '../src/main/vault/vault-schema.js';

const HEADER = 'Alias,Hostname,Port,Username,Password,KeyFile,KeyPassphrase,Folder';

async function createExport(rows: string[]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'termius-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'keys'));
  await writeFile(join(directory, 'keys', 'id'), 'KEY-A');
  await writeFile(join(directory, 'secret.txt'), 'outside');
  await writeFile(join(directory, 'hosts.csv'), [HEADER, ...rows].join('\n'));
  return directory;
}

describe('Termius import', () => {
  it('imports passwords, keys and folders, storing a shared key once', async () => {
    const directory = await createExport([
      'wms,10.0.0.1,22,root,"p,a""ss",,,Producție',
      'erp,10.0.0.2,2222,root,,id,phrase,Producție',
      'erp2,10.0.0.3,22,root,,id,phrase,',
    ]);

    const { data, report } = importSources(EMPTY_VAULT_DATA, await readTermiusFolder(directory));

    expect(report).toEqual({ imported: 3, skipped: [] });
    expect(data.hosts[0]?.authentication).toEqual({ type: 'password', password: 'p,a"ss' });
    expect(data.hosts[1]).toMatchObject({ port: 2222, authentication: { keyId: data.keys[0]?.id } });
    expect(data.keys).toMatchObject([{ privateKey: 'KEY-A', passphrase: 'phrase' }]);
    expect(data.folders).toHaveLength(1);
  });

  it('adds nothing when the same folder is imported twice', async () => {
    const sources = await readTermiusFolder(await createExport(['wms,10.0.0.1,22,root,pass,,,']));
    const first = importSources(EMPTY_VAULT_DATA, sources);

    const second = importSources(first.data, sources);

    expect(second).toEqual({ data: first.data, report: { imported: 0, skipped: ['wms'] } });
  });

  it('skips hosts without a user, with a missing key or with a key outside the folder', async () => {
    const directory = await createExport([
      'no-user,10.0.0.1,22,,pass,,,', 'lost-key,10.0.0.2,22,root,,gone,,', 'escape,10.0.0.3,22,root,,../secret.txt,,',
    ]);

    const { data, report } = importSources(EMPTY_VAULT_DATA, await readTermiusFolder(directory));

    expect(report.skipped).toEqual(['no-user', 'lost-key', 'escape']);
    expect(data).toEqual(EMPTY_VAULT_DATA);
  });

  it('does not quote file contents when the file is invalid', async () => {
    const directory = await createExport([]);
    await writeFile(join(directory, 'hosts.csv'), 'Alias,Password\nwms,super-secret');

    await expect(readTermiusFolder(directory)).rejects.toMatchObject({
      code: 'IMPORT_INVALID',
      message: 'No usable hosts.csv in the chosen folder (ZodError)',
    });
  });
});
