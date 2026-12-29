import { describe, expect, it } from 'vitest';

import { droppedFilesSchema, requestSchemas } from '@main/ipc/request-schemas.js';
import { CHANNELS, type Channel } from '@shared/ipc-contract.js';

const ID = '0b7c2f0e-6f5b-4a53-9d0e-3f1f5a0f7c11';
const HOST = {
  id: null,
  label: 'web-1',
  icon: 'server',
  hostname: '192.0.2.1',
  port: 22,
  username: 'deploy',
  groupId: '',
  authentication: 'password',
  password: 'secret',
  keyId: '',
};
const LOGIN = {
  sessionId: ID,
  id: null,
  engine: 'mysql',
  hostname: '127.0.0.1',
  port: 3306,
  username: 'app',
  password: '',
  database: '',
  allowsChanges: false,
};
const TABLE = { sessionId: ID, loginId: ID, database: 'shop', table: 'orders' };
const FIND = { type: 'find', filter: '', sort: '' };

function accepts(channel: Channel, payload: unknown): boolean {
  return requestSchemas[channel].safeParse(payload).success;
}

describe('requestSchemas', () => {
  it.each(CHANNELS)('refuses anything unexpected on %s', (channel) => {
    expect(accepts(channel, { surprise: true })).toBe(false);
    expect(accepts(channel, 'text')).toBe(false);
  });

  it.each<[Channel, unknown]>([
    ['inventory:save-host', HOST],
    ['inventory:move-host', { hostId: ID, groupId: '' }],
    ['terminal:open', { sessionId: ID, columns: 80, rows: 24 }],
    ['files:list', { sessionId: ID, path: null }],
    ['files:save-text', { sessionId: ID, path: '/a', content: '', expectedVersion: null }],
    ['database:save-login', LOGIN],
    ['database:save-login', { ...LOGIN, engine: 'mongodb', username: '' }],
    ['database:rows', { ...TABLE, page: 0, sort: { column: 'id', isDescending: true } }],
    ['database:documents', { ...TABLE, query: FIND, page: 0 }],
    ['database:documents', { ...TABLE, query: { type: 'aggregate', pipeline: '[]' }, page: 0 }],
  ])('accepts a proper request on %s', (channel, payload) => {
    expect(accepts(channel, payload)).toBe(true);
  });

  it.each<[string, Channel, unknown]>([
    ['a host name that ssh would take for an option', 'inventory:save-host', { ...HOST, hostname: '-oProxyCommand=x' }],
    ['a username with a line break', 'inventory:save-host', { ...HOST, username: 'a\nb' }],
    ['a port that does not exist', 'inventory:save-host', { ...HOST, port: 70_000 }],
    ['a new host without its password', 'inventory:save-host', { ...HOST, password: '' }],
    ['a key login without a key', 'inventory:save-host', { ...HOST, authentication: 'key' }],
    ['an id that is no id', 'session:close', { sessionId: '../etc' }],
    ['a giant terminal', 'terminal:open', { sessionId: ID, columns: 1_000_000, rows: 24 }],
    ['negative bytes', 'terminal:acknowledge', { sessionId: ID, bytes: -1 }],
    ['copying nothing', 'files:send', { sessionId: ID, localPaths: [], directory: '/' }],
    ['a nameless MySQL account', 'database:save-login', { ...LOGIN, username: ' ' }],
    ['an unknown kind of database', 'database:save-login', { ...LOGIN, engine: 'oracle' }],
    ['a page before the first', 'database:rows', { ...TABLE, page: -1, sort: null }],
    ['an unknown kind of query', 'database:documents', { ...TABLE, query: { type: 'delete', filter: '' }, page: 0 }],
  ])('refuses %s', (_name, channel, payload) => {
    expect(accepts(channel, payload)).toBe(false);
  });

  it('limits how many files can be dropped at once', () => {
    const drop = (count: number): boolean =>
      droppedFilesSchema.safeParse({
        sessionId: ID,
        directory: '/',
        localPaths: Array.from({ length: count }, () => '/a'),
      }).success;

    expect(drop(500)).toBe(true);
    expect(drop(501)).toBe(false);
  });
});
