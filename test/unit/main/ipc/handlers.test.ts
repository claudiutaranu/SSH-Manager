import { randomUUID } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import type { HandlerDependencies, RequestHandlers } from '@main/ipc/handler-types.js';
import { createRequestHandlers } from '@main/ipc/request-handlers.js';
import { KeyCatalog } from '@main/inventory/key-catalog.js';
import { FilesBeingWritten } from '@main/remote-files/files-being-written.js';
import type { SftpSession } from '@main/ssh/sftp-session.js';
import type { VaultService } from '@main/vault/vault-service.js';
import { createKey } from '@support/key-fixtures.js';
import { standIn } from '@support/stand-in.js';
import { addHost, buildHost, createSandbox, NEW_PASSWORD, PASSWORD } from '@support/vault-fixtures.js';

type Setup = {
  handlers: RequestHandlers;
  vault: VaultService;
  ask: ReturnType<typeof vi.fn<(name: string) => Promise<boolean>>>;
  sftp: {
    deleteFile: ReturnType<typeof vi.fn>;
    deleteEmptyDirectory: ReturnType<typeof vi.fn>;
    rename: ReturnType<typeof vi.fn>;
  };
  files: FilesBeingWritten;
  databases: { forgetLogin: ReturnType<typeof vi.fn> };
  copyText: ReturnType<typeof vi.fn>;
  quickUnlock: { enable: ReturnType<typeof vi.fn>; refresh: ReturnType<typeof vi.fn> };
};

/** A real vault. The questions to the user and the server are stand-ins. */
async function setUp(): Promise<Setup> {
  const { open } = await createSandbox();
  const vault = await open();
  await vault.create(PASSWORD);
  const ask = vi.fn<(name: string) => Promise<boolean>>().mockResolvedValue(true);
  const sftp = { deleteFile: vi.fn(), deleteEmptyDirectory: vi.fn(), rename: vi.fn() };
  const files = new FilesBeingWritten();
  const databases = {
    logins: () => [
      {
        id: 'l1',
        engine: 'mysql',
        hostname: '127.0.0.1',
        port: 3306,
        username: 'app',
        database: '',
        allowsChanges: false,
      } as const,
    ],
    forgetLogin: vi.fn(),
  };
  const copyText = vi.fn();
  const quickUnlock = { enable: vi.fn(), refresh: vi.fn() };
  const dependencies = standIn<HandlerDependencies>({
    vault,
    catalog: new KeyCatalog(),
    prompts: {
      confirmRemoval: ask,
      confirmReveal: ask,
      confirmGroupRemoval: ask,
      confirmMerge: ask,
      confirmDelete: ask,
      confirmForget: ask,
    },
    files,
    databases,
    sessions: {
      files: () => Promise.resolve(standIn<SftpSession>(sftp)),
      hostIdOf: () => 'host',
      nameOf: () => '“web” (root@192.0.2.1)',
    },
    copyText,
    quickUnlock,
  });
  const handlers = createRequestHandlers(dependencies);
  return { handlers, vault, ask, sftp, files, databases, copyText, quickUnlock };
}

describe('request handlers', () => {
  it('deletes a host only after the user confirmed', async () => {
    const { handlers, vault, ask } = await setUp();
    const host = buildHost();
    await vault.update(addHost(host));

    ask.mockResolvedValueOnce(false);
    await handlers['inventory:delete-host']({ id: host.id });
    expect(vault.read().hosts).toHaveLength(1);
    expect(ask).toHaveBeenCalledWith(host.label);

    await handlers['inventory:delete-host']({ id: host.id });
    expect(vault.read().hosts).toEqual([]);
  });

  it('shows a saved password only after the user confirmed', async () => {
    const { handlers, vault, ask } = await setUp();
    const host = buildHost();
    await vault.update(addHost(host));

    ask.mockResolvedValueOnce(false);
    expect(await handlers['inventory:reveal-password']({ id: host.id })).toBeNull();
    expect(await handlers['inventory:reveal-password']({ id: host.id })).toEqual({ password: 'server-secret' });
    expect(await handlers['inventory:reveal-password']({ id: randomUUID() })).toBeNull();
  });

  it('does not show it when the app was locked while the question was open', async () => {
    const { handlers, vault, ask } = await setUp();
    const host = buildHost();
    await vault.update(addHost(host));
    ask.mockImplementationOnce(async () => {
      await vault.lock();
      return true;
    });

    await expect(handlers['inventory:reveal-password']({ id: host.id })).rejects.toMatchObject({ code: 'LOCKED' });
  });

  it('keeps one of several identical keys, and the hosts go on using it', async () => {
    const { handlers, vault, ask } = await setUp();
    const { privateKey } = createKey();
    const input = { privateKey, passphrase: '' };
    const kept = await handlers['inventory:save-key']({ label: 'first', ...input });
    const copy = await handlers['inventory:save-key']({ label: 'copy', ...input });
    const other = await handlers['inventory:save-key']({
      label: 'other',
      privateKey: createKey().privateKey,
      passphrase: '',
    });
    await vault.update(addHost(buildHost({ authentication: { type: 'key', keyId: copy.id } })));

    await handlers['inventory:merge-key']({ id: other.id });
    expect(ask).not.toHaveBeenCalled();
    await handlers['inventory:merge-key']({ id: kept.id });

    expect(ask).toHaveBeenCalledWith('first', 1);
    expect(vault.read().keys.map(({ label }) => label)).toEqual(['first', 'other']);
    expect(vault.read().hosts[0]?.authentication).toEqual({ type: 'key', keyId: kept.id });
  });

  it('copies the public part of a key, never the private one', async () => {
    const { handlers, copyText } = await setUp();
    const { privateKey, publicKey } = createKey();
    const { id } = await handlers['inventory:save-key']({ label: 'ops', privateKey, passphrase: '' });

    await handlers['inventory:copy-public-key']({ id });

    expect(copyText).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(publicKey));
    expect(copyText).not.toHaveBeenCalledWith(expect.stringContaining('PRIVATE'));
  });

  it('keeps the hosts of a deleted group, and creates, renames and fills groups', async () => {
    const { handlers, vault } = await setUp();
    const host = buildHost();
    await vault.update(addHost(host));

    const { id } = await handlers['inventory:create-group']({ label: 'Shop' });
    await handlers['inventory:move-host']({ hostId: host.id, groupId: id });
    await handlers['inventory:rename-group']({ id, label: 'Store' });
    expect(vault.read().folders).toMatchObject([{ id, label: 'Store' }]);
    expect(vault.read().hosts[0]?.folderId).toBe(id);

    await handlers['inventory:delete-group']({ id });
    expect(vault.read().hosts).toMatchObject([{ folderId: null }]);
  });

  it('deletes a file on the server only after the user confirmed, and a folder only when it is empty', async () => {
    const { handlers, ask, sftp } = await setUp();
    const target = { sessionId: randomUUID(), path: '/srv/a' };

    ask.mockResolvedValueOnce(false);
    await handlers['files:delete']({ ...target, type: 'file' });
    expect(sftp.deleteFile).not.toHaveBeenCalled();

    await handlers['files:delete']({ ...target, type: 'link' });
    await handlers['files:delete']({ ...target, type: 'directory' });
    expect(sftp.deleteFile).toHaveBeenCalledExactlyOnceWith('/srv/a');
    expect(sftp.deleteEmptyDirectory).toHaveBeenCalledExactlyOnceWith('/srv/a');
  });

  it('turns Touch ID on only for an open vault, and gives it the new key after every unlock', async () => {
    const { handlers, vault, quickUnlock } = await setUp();
    await vault.lock();

    expect(() => handlers['vault:touch-id-enable'](null)).toThrow(expect.objectContaining({ code: 'LOCKED' }));
    expect(quickUnlock.enable).not.toHaveBeenCalled();

    await expect(handlers['vault:unlock']({ password: 'wrong' })).rejects.toThrow();
    expect(quickUnlock.refresh).not.toHaveBeenCalled();
    await handlers['vault:unlock']({ password: PASSWORD });
    expect(quickUnlock.refresh).toHaveBeenCalledOnce();
    await handlers['vault:change-password']({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(quickUnlock.refresh).toHaveBeenCalledTimes(2);
  });

  it('neither deletes nor renames a file while it is being written, nor its folder', async () => {
    const { handlers, sftp, files } = await setUp();
    const sessionId = randomUUID();
    const [folder, file, similar] = ['/srv/site', '/srv/site/a.txt', '/srv/site-old'];
    const busy = { code: 'FILE_BUSY' };

    await files.write('host', file, async () => {
      await expect(handlers['files:delete']({ sessionId, path: file, type: 'file' })).rejects.toMatchObject(busy);
      await expect(handlers['files:rename']({ sessionId, from: file, to: '/srv/b' })).rejects.toMatchObject(busy);
      await expect(handlers['files:rename']({ sessionId, from: folder, to: '/srv/b' })).rejects.toMatchObject(busy);
      expect(sftp.deleteFile).not.toHaveBeenCalled();
      expect(sftp.rename).not.toHaveBeenCalled();
      await handlers['files:rename']({ sessionId, from: similar, to: '/srv/c' });
    });
    await handlers['files:rename']({ sessionId, from: folder, to: '/srv/b' });

    expect(sftp.rename.mock.calls).toEqual([
      [similar, '/srv/c'],
      [folder, '/srv/b'],
    ]);
  });

  it('forgets a database login only after the user confirmed', async () => {
    const { handlers, ask, databases } = await setUp();
    const ref = { sessionId: randomUUID(), loginId: 'l1' };

    ask.mockResolvedValueOnce(false);
    expect(await handlers['database:forget-login'](ref)).toEqual({ isForgotten: false });
    expect(databases.forgetLogin).not.toHaveBeenCalled();
    expect(ask).toHaveBeenCalledWith('app@127.0.0.1:3306');

    expect(await handlers['database:forget-login'](ref)).toEqual({ isForgotten: true });
    expect(databases.forgetLogin).toHaveBeenCalledWith(ref);
  });
});
