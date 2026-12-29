import { describe, expect, it, onTestFinished } from 'vitest';

import type { DatabaseLoginInput } from '@shared/database.js';
import { openDatabases } from '@support/database-sandbox.js';
import { ADMIN_PASSWORD as MONGO_PASSWORD, hasMongo, startMongo } from '@support/mongo-fixture.js';
import { ADMIN_PASSWORD as POSTGRES_PASSWORD, hasPostgres, startPostgres } from '@support/postgres-fixture.js';
import { hasSshd } from '@support/ssh-fixtures.js';

const SHARED = { id: null, allowsChanges: false, hostname: '127.0.0.1', username: 'app' } as const;
const POSTGRES: DatabaseLoginInput = {
  ...SHARED,
  engine: 'postgresql',
  port: 33_971,
  password: POSTGRES_PASSWORD,
  database: 'postgres',
};
const MONGO: DatabaseLoginInput = {
  ...SHARED,
  engine: 'mongodb',
  port: 33_972,
  password: MONGO_PASSWORD,
  database: '',
};

describe.skipIf(!hasPostgres || !hasMongo || !hasSshd)('two database servers of one host', () => {
  it('are read at the same time through one SSH connection, and forgotten one by one', async () => {
    const postgres = await startPostgres(POSTGRES.port);
    onTestFinished(() => postgres.stop());
    const mongo = await startMongo(MONGO.port);
    onTestFinished(() => mongo.stop());
    await mongo.admin.db('shop').collection('orders').insertOne({ total: 7 });
    const { databases, sessionId, ref } = await openDatabases(POSTGRES);
    const second = { sessionId, loginId: await databases.saveLogin(sessionId, MONGO) };

    const [rows, collections] = await Promise.all([
      databases.query({ ...ref, database: 'postgres', sql: 'SELECT 1' }),
      databases.tables(second, 'shop'),
    ]);
    expect(rows.rows).toEqual([['1']]);
    expect(collections).toMatchObject([{ name: 'orders' }]);
    expect(databases.logins(sessionId)).toMatchObject([{ engine: 'postgresql' }, { engine: 'mongodb' }]);

    // The same account once more is still the same one.
    expect(await databases.saveLogin(sessionId, MONGO)).toBe(second.loginId);

    await databases.forgetLogin(ref);

    expect(await databases.tables(second, 'shop')).toHaveLength(1);
    await expect(databases.overview(ref)).rejects.toMatchObject({ code: 'DATABASE_NO_LOGIN' });
  });
});
