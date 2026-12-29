import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MongoClient } from 'mongodb';
import { vi } from 'vitest';

/** Set to the path of mongod to run these tests. Most computers do not have it. */
const MONGOD_PATH = process.env.TEST_MONGOD ?? '';
export const hasMongo = MONGOD_PATH !== '';
export const ADMIN_PASSWORD = "parola: bazei ș'@/%";

export type MongoSandbox = { admin: MongoClient; stop: () => Promise<void> };

type Server = { address: string; stop: () => Promise<void> };

/** With an empty data folder, and reachable only from this machine. */
async function startServer(port: number, options: readonly string[]): Promise<Server> {
  const directory = await mkdtemp(join(tmpdir(), 'mongo-'));
  const place = ['--dbpath', directory, '--port', String(port), '--bind_ip', '127.0.0.1'];
  const server = spawn(MONGOD_PATH, [...place, ...options, '--nounixsocket', '--wiredTigerCacheSizeGB', '0.25'], {
    stdio: 'ignore',
  });
  return {
    address: `mongodb://127.0.0.1:${port}`,
    stop: async () => {
      const hasStopped = new Promise((resolve) => server.once('exit', resolve));
      server.kill();
      await hasStopped;
      await rm(directory, { recursive: true, force: true });
    },
  };
}

/** A real MongoDB server that asks for a login. */
export async function startMongo(port: number): Promise<MongoSandbox> {
  const { address, stop } = await startServer(port, ['--auth']);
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
      await stop();
    },
  };
}

/** One server that keeps the log by which it knows a change that arrives twice. It asks for no login. */
export async function startReplicaSet(port: number): Promise<MongoSandbox> {
  const { address, stop } = await startServer(port, ['--replSet', 'rs']);
  const admin = new MongoClient(address, { directConnection: true });
  const members = [{ _id: 0, host: `127.0.0.1:${port}` }];
  await admin.db('admin').command({ replSetInitiate: { _id: 'rs', members } });
  await vi.waitFor(
    async () => {
      const { isWritablePrimary } = await admin.db('admin').command({ hello: 1 });
      if (isWritablePrimary !== true) throw new Error('Not ready yet');
    },
    { timeout: 15_000, interval: 100 },
  );
  return {
    admin,
    stop: async () => {
      await admin.close();
      await stop();
    },
  };
}
