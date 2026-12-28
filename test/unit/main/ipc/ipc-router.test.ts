import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '@main/app-error.js';
import { registerIpcRoutes } from '@main/ipc/ipc-router.js';
import { CHANNELS, DROPPED_FILES_CHANNEL } from '@shared/ipc-contract.js';
import { standIn } from '@support/stand-in.js';

type Listener = (event: object, payload: unknown) => Promise<unknown>;
type Options = Parameters<typeof registerIpcRoutes>[0];

const { listeners } = vi.hoisted(() => ({ listeners: new Map<string, Listener>() }));
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, listener: Listener) => listeners.set(channel, listener) },
}));

const SESSION_ID = '0b7c2f0e-6f5b-4a53-9d0e-3f1f5a0f7c11';
const mainFrame = {};
const page = { mainFrame };
const vault = { isUnlocked: true };
const upload = vi.fn(() => Promise.resolve({ leftOut: 0 }));
const handle = vi.fn<(payload: unknown) => unknown>(() => 'done');

function call(
  channel: string,
  payload: unknown,
  event: object = { sender: page, senderFrame: mainFrame },
): Promise<unknown> {
  const listener = listeners.get(channel);
  if (!listener) throw new Error(`Nobody listens to ${channel}`);
  return listener(event, payload);
}

describe('registerIpcRoutes', () => {
  beforeEach(() => {
    listeners.clear();
    handle.mockReset().mockReturnValue('done');
    upload.mockClear();
    vault.isUnlocked = true;
    const handlers = Object.fromEntries(CHANNELS.map((channel) => [channel, handle]));
    registerIpcRoutes(standIn<Options>({ page, vault, handlers, transfers: { upload } }));
  });

  it('listens to every channel of the contract, and to nothing else', () => {
    expect([...listeners.keys()].sort()).toEqual([...CHANNELS, DROPPED_FILES_CHANNEL].sort());
  });

  it('answers our own page', async () => {
    expect(await call('vault:status', null)).toEqual({ ok: true, value: 'done' });
  });

  it.each([
    ['another window', { sender: {}, senderFrame: mainFrame }],
    ['a frame inside our page', { sender: page, senderFrame: {} }],
  ])('refuses %s', async (_name, event) => {
    expect(await call('inventory:read', null, event)).toMatchObject({ ok: false, code: 'UNEXPECTED' });
    expect(handle).not.toHaveBeenCalled();
  });

  it('refuses a request of the wrong shape without repeating what was in it', async () => {
    const answer = await call('vault:unlock', { password: 'secret-1', extra: 'secret-2' });

    expect(answer).toMatchObject({ ok: false, code: 'INVALID_REQUEST' });
    expect(JSON.stringify(answer)).not.toContain('secret');
    expect(handle).not.toHaveBeenCalled();
  });

  it('allows only the vault itself and the upkeep of terminals while locked', async () => {
    vault.isUnlocked = false;
    const id = SESSION_ID;

    expect(await call('vault:status', null)).toMatchObject({ ok: true });
    expect(await call('terminal:acknowledge', { sessionId: id, bytes: 1 })).toMatchObject({ ok: true });
    expect(await call('terminal:resize', { sessionId: id, columns: 80, rows: 24 })).toMatchObject({ ok: true });
    expect(handle).toHaveBeenCalledTimes(3);

    const refused: [string, unknown][] = [
      ['inventory:read', null],
      ['inventory:reveal-password', { id }],
      ['terminal:write', { sessionId: id, data: 'x' }],
      ['files:list', { sessionId: id, path: null }],
      ['files:list-local', { path: null }],
      ['database:tables', { sessionId: id, loginId: id, database: 'shop' }],
      ['session:connect', { hostId: id }],
      [DROPPED_FILES_CHANNEL, { sessionId: id, directory: '/', localPaths: ['/tmp/a'] }],
    ];
    for (const [channel, payload] of refused) {
      expect(await call(channel, payload), channel).toMatchObject({ ok: false, code: 'LOCKED' });
    }
    expect(handle).toHaveBeenCalledTimes(3);
    expect(upload).not.toHaveBeenCalled();
  });

  it('sends failures as data, with their code', async () => {
    handle.mockRejectedValueOnce(new AppError('KEY_IN_USE', 'Used by web-1'));
    expect(await call('vault:status', null)).toEqual({ ok: false, code: 'KEY_IN_USE', message: 'Used by web-1' });

    handle.mockImplementationOnce(() => {
      throw new TypeError('broken');
    });
    expect(await call('vault:status', null)).toEqual({ ok: false, code: 'UNEXPECTED', message: 'broken' });
  });

  it('passes on files that were dropped on the page', async () => {
    const drop = { sessionId: SESSION_ID, directory: '/srv', localPaths: ['/tmp/a'] };

    expect(await call(DROPPED_FILES_CHANNEL, drop)).toEqual({ ok: true, value: { leftOut: 0 } });
    expect(upload).toHaveBeenCalledWith(drop);
  });
});
