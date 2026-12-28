import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MongoClient } from 'mongodb';

/** Set to the path of mongod to run these tests. Most computers do not have it. */
const MONGOD_PATH = process.env.TEST_MONGOD ?? '';
export const hasMongo = MONGOD_PATH !== '';
export const ADMIN_PASSWORD = "parola: bazei ș'@/%";

export type MongoSandbox = { admin: MongoClient; stop: () => Promise<void> };

/** A real MongoDB server that asks for a login, with an empty data folder, reachable only from this machine. */
export async function startMongo(port: number): Promise<MongoSandbox> {
  const directory = await mkdtemp(join(tmpdir(), 'mongo-'));
  const options = ['--dbpath', directory, '--port', String(port), '--bind_ip', '127.0.0.1', '--auth'];
  const server = spawn(MONGOD_PATH, [...options, '--nounixsocket', '--wiredTigerCacheSizeGB', '0.25'], {
    stdio: 'ignore',
  });
  const address = `mongodb://127.0.0.1:${port}`;
  const first = new MongoClient(address, { directConnection: true });
  // Without any user yet, the server lets this computer make the first one.
  await first.db('admin').command({ createUser: 'app', pwd: ADMIN_PASSWORD, roles: ['root'] });
  await first.close();
  const admin = new MongoClient(address, {
    directConnection: true,
    auth: { username: 'app', password: ADMIN_PASSWORD },
  });
  return {
    admin,
    stop: async () => {
      await admin.close();
      const hasStopped = new Promise((resolve) => server.once('exit', resolve));
      server.kill();
      await hasStopped;
      await rm(directory, { recursive: true, force: true });
    },
  };
}
