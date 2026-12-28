import { MongoNetworkError, MongoServerError, MongoServerSelectionError, type TopologyDescription } from 'mongodb';
import { describe, expect, it } from 'vitest';

import { AppError } from '@main/app-error.js';
import { toDatabaseError } from '@main/database/database-errors.js';
import { toMongoError } from '@main/database/mongo/mongo-errors.js';
import { SshError } from '@main/ssh/ssh-errors.js';
import { standIn } from '@support/stand-in.js';

function withDetails(message: string, details: object): Error {
  return Object.assign(new Error(message), details);
}

describe('toDatabaseError', () => {
  it.each([
    [
      'a MySQL login',
      withDetails('Access denied', { errno: 1045, code: 'ER_ACCESS_DENIED_ERROR' }),
      'DATABASE_LOGIN_FAILED',
    ],
    ['a PostgreSQL login', withDetails('password authentication failed', { code: '28P01' }), 'DATABASE_LOGIN_FAILED'],
    ['a write in PostgreSQL', withDetails('read-only transaction', { code: '25006' }), 'DATABASE_READ_ONLY'],
    ['a slow query in PostgreSQL', withDetails('canceling statement', { code: '57014' }), 'DATABASE_TOO_SLOW'],
    ['an ended connection', new Error('Connection terminated unexpectedly'), 'DATABASE_CLOSED'],
    ['a mistake in a query', withDetails('no such column', { errno: 1054 }), 'DATABASE_FAILED'],
  ])('recognizes %s', (_name, error, code) => {
    expect(toDatabaseError(error)).toMatchObject({ code });
  });

  it('keeps what the server said about a mistake, and errors that are explained already', () => {
    const known = [new AppError('DATABASE_CLOSED', 'x'), new SshError('TUNNEL_FORBIDDEN', 'x')];

    expect(toDatabaseError(new Error('no such column')).message).toBe('no such column');
    for (const error of known) expect(toDatabaseError(error)).toBe(error);
  });
});

describe('toMongoError', () => {
  it.each([
    ['a login', new MongoServerError({ message: 'Authentication failed.', code: 18 }), 'DATABASE_LOGIN_FAILED'],
    ['a slow query', new MongoServerError({ message: 'exceeded time limit', code: 50 }), 'DATABASE_TOO_SLOW'],
    ['a lost connection', new MongoNetworkError('connection closed'), 'DATABASE_CLOSED'],
    ['anything else', new Error('odd'), 'DATABASE_FAILED'],
    ['something that is no error', 'odd', 'DATABASE_FAILED'],
  ])('recognizes %s', (_name, error, code) => {
    expect(toMongoError(error)).toMatchObject({ code });
  });

  it('leaves out the whole command that the server repeats', () => {
    const message = 'not authorized on shop to execute command { find: "orders", lsid: { id: UUID("1") } }';

    expect(toMongoError(new MongoServerError({ message, code: 13 })).message).toBe('not authorized on shop');
  });

  it('is about the address when no server answers', () => {
    const error = new MongoServerSelectionError('timed out', standIn<TopologyDescription>({}));

    expect(toMongoError(error)).toMatchObject({ code: 'TUNNEL_FAILED' });
  });
});
