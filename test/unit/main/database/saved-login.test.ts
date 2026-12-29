import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, type Duplex } from 'node:stream';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { Databases } from '@main/database/databases.js';
import { stopQuery, type StopQuery } from '@main/database/unfinished-queries.js';
import { writeWholeFile } from '@main/files/write-whole-file.js';
import { addHost, buildHost, createSandbox, PASSWORD } from '@support/vault-fixtures.js';

const SAVED = {
  id: '5d0c1c52-0f5e-4a0e-9a55-4d5b3c1f7e02',
  engine: 'mysql',
  hostname: '127.0.0.1',
  port: 3306,
  username: 'app',
  password: 'db-secret',
  database: '',
  allowsChanges: false,
} as const;

describe('a saved database password', () => {
  it.each([
    ['address', { hostname: 'elsewhere.example' }],
    ['port', { port: 3307 }],
    ['kind of server', { engine: 'postgresql' }],
  ] as const)('is not sent anywhere when the %s changes', async (_name, change) => {
    const vault = await (await createSandbox()).open();
    await vault.create(PASSWORD);
    const host = buildHost({ databases: [SAVED] });
    await vault.update(addHost(host));
    const openTunnel = vi.fn();
    const sessions = { hostIdOf: () => host.id, openTunnel };
    const databases = new Databases({ vault, sessions, prompts: { chooseExportLocation: vi.fn() } });

    const saving = databases.saveLogin('s1', { ...SAVED, ...change, password: '' });

    await expect(saving).rejects.toMatchObject({ code: 'PASSWORD_REQUIRED' });
    expect(openTunnel).not.toHaveBeenCalled();
    expect(JSON.stringify(databases.logins('s1'))).not.toContain('db-secret');
  });
});

describe('the databases of a host', () => {
  it('can be forgotten one by one', async () => {
    const vault = await (await createSandbox()).open();
    await vault.create(PASSWORD);
    const other = { ...SAVED, id: randomUUID(), engine: 'mongodb', port: 27_017, password: 'mongo-secret' } as const;
    const host = buildHost({ databases: [SAVED, other] });
    await vault.update(addHost(host));
    const sessions = { hostIdOf: () => host.id, openTunnel: vi.fn() };
    const databases = new Databases({ vault, sessions, prompts: { chooseExportLocation: vi.fn() } });

    await databases.forgetLogin({ sessionId: 's1', loginId: SAVED.id });

    expect(databases.logins('s1')).toMatchObject([{ id: other.id, engine: 'mongodb' }]);
    expect(JSON.stringify(vault.read())).toContain('mongo-secret');
    expect(JSON.stringify(vault.read())).not.toContain('db-secret');
    await expect(databases.overview({ sessionId: 's1', loginId: SAVED.id })).rejects.toMatchObject({
      code: 'DATABASE_NO_LOGIN',
    });
  });
});

describe('changing a database', () => {
  it('is possible only for a login where the user allowed it, and never again once it was taken back', async () => {
    const vault = await (await createSandbox()).open();
    await vault.create(PASSWORD);
    const allowed = { ...SAVED, id: randomUUID(), port: 3307, allowsChanges: true } as const;
    const host = buildHost({ databases: [SAVED, allowed] });
    await vault.update(addHost(host));
    const sessions = { hostIdOf: () => host.id, openTunnel: vi.fn() };
    const databases = new Databases({ vault, sessions, prompts: { chooseExportLocation: vi.fn() } });
    const refused = { name: 'AppError', code: 'DATABASE_READ_ONLY' };
    const write = (loginId: string) => () => databases.sqlWriterFor({ sessionId: 's1', loginId });

    expect(write(SAVED.id)).toThrow(expect.objectContaining(refused));
    expect(write(randomUUID())).toThrow(expect.objectContaining(refused));
    expect(write(allowed.id)).not.toThrow();
    await vault.update((data) => ({
      ...data,
      hosts: data.hosts.map((item) => ({ ...item, databases: [{ ...allowed, allowsChanges: false }] })),
    }));
    expect(write(allowed.id)).toThrow(expect.objectContaining(refused));
  });
});

describe('stopQuery', () => {
  const login = { ...SAVED, port: 1 };

  it('tries once more when the first attempt fails', async () => {
    const stop = vi.fn<StopQuery>().mockRejectedValueOnce(new Error('lost')).mockResolvedValue();
    const openStream = (): Promise<Duplex> => Promise.resolve(new PassThrough());

    expect(await stopQuery(stop, openStream, login)).toBe(true);
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('says so when it never worked', async () => {
    const openStream = (): Promise<Duplex> => Promise.reject(new Error('no tunnel'));

    expect(await stopQuery(vi.fn<StopQuery>(), openStream, login)).toBe(false);
  });
});

describe('writeWholeFile', () => {
  it('writes for this user only, and keeps the old file when it fails', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'export-'));
    onTestFinished(() => rm(directory, { recursive: true, force: true }));
    const path = join(directory, 'out.csv');
    await writeFile(path, 'old');

    const failing = writeWholeFile(path, async (write) => {
      await write('half');
      throw new Error('lost');
    });
    await expect(failing).rejects.toThrow('lost');
    expect(await readFile(path, 'utf8')).toBe('old');
    expect(await readdir(directory)).toEqual(['out.csv']);

    await writeWholeFile(path, (write) => write('new'));
    expect(await readFile(path, 'utf8')).toBe('new');
    if (process.platform !== 'win32') expect((await stat(path)).mode & 0o777).toBe(0o600);
  });
});
