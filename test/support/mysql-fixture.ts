import { execFileSync, spawn } from 'node:child_process';
import { chmod, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { createConnection, type Connection } from 'mysql2/promise';

const START_ATTEMPTS = 200;
const START_RETRY_MS = 100;

/** Set to the path of mysqld to run these tests. They need a server program that most computers do not have. */
const MYSQLD_PATH = process.env.TEST_MYSQLD ?? '';
export const hasMysql = MYSQLD_PATH !== '';

export type MysqlSandbox = { port: number; admin: Connection; stop: () => Promise<void> };

async function connectAsAdmin(socketPath: string): Promise<Connection> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await createConnection({ socketPath, user: 'root', multipleStatements: true });
    } catch (error) {
      if (attempt >= START_ATTEMPTS) throw error;
      await delay(START_RETRY_MS);
    }
  }
}

/** A real MySQL server with an empty data folder, reachable only from this machine. */
export async function startMysql(port: number): Promise<MysqlSandbox> {
  const directory = await mkdtemp(join(tmpdir(), 'mysql-'));
  const socketPath = join(directory, 'socket');
  const options = ['--no-defaults', `--datadir=${join(directory, 'data')}`];
  if (userInfo().uid === 0) {
    // MySQL refuses to run as root, and its own user must be able to enter the folder.
    options.push('--user=mysql');
    await chmod(directory, 0o777);
  }
  execFileSync(MYSQLD_PATH, [...options, '--initialize-insecure'], { stdio: 'ignore' });
  const server = spawn(
    MYSQLD_PATH,
    [...options, `--port=${port}`, '--bind-address=127.0.0.1', `--socket=${socketPath}`, '--mysqlx=OFF'],
    { stdio: 'ignore' },
  );
  const admin = await connectAsAdmin(socketPath);
  return {
    port,
    admin,
    stop: async () => {
      await admin.end();
      const hasStopped = new Promise((resolve) => server.once('exit', resolve));
      server.kill();
      await hasStopped;
      await rm(directory, { recursive: true, force: true });
    },
  };
}
