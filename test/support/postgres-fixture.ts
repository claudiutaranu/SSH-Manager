import { execFileSync, spawn } from 'node:child_process';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import pg from 'pg';

const START_ATTEMPTS = 200;
const START_RETRY_MS = 100;

/** Set to the folder of the PostgreSQL programs to run these tests. Most computers do not have them. */
const POSTGRES_BIN = process.env.TEST_POSTGRES ?? '';
export const hasPostgres = POSTGRES_BIN !== '';
export const ADMIN_PASSWORD = 'parola bazei ș\'"';

export type PostgresSandbox = {
  port: number;
  connect: (database: string) => Promise<pg.Client>;
  stop: () => Promise<void>;
};

/** A real PostgreSQL server with an empty data folder, reachable only from this machine. */
export async function startPostgres(port: number): Promise<PostgresSandbox> {
  const directory = await mkdtemp(join(tmpdir(), 'postgres-'));
  const passwordFile = join(directory, 'password');
  const data = join(directory, 'data');
  await writeFile(passwordFile, ADMIN_PASSWORD);
  // PostgreSQL refuses to run as root, and its own user must be able to enter the folder.
  const isRoot = userInfo().uid === 0;
  if (isRoot) await chmod(directory, 0o777);
  const [program, prefix] = isRoot ? ['runuser', ['-u', 'postgres', '--']] : ['env', []];
  const options = ['-D', data, '-U', 'app', '--auth=scram-sha-256', `--pwfile=${passwordFile}`, '--encoding=UTF8'];
  execFileSync(program, [...prefix, join(POSTGRES_BIN, 'initdb'), ...options, '--locale=C.UTF-8'], { stdio: 'ignore' });
  const settings = ['-D', data, '-p', String(port), '-h', '127.0.0.1', '-k', directory];
  const server = spawn(program, [...prefix, join(POSTGRES_BIN, 'postgres'), ...settings], { stdio: 'ignore' });

  const connect = async (database: string): Promise<pg.Client> => {
    for (let attempt = 0; ; attempt += 1) {
      const client = new pg.Client({ host: '127.0.0.1', port, user: 'app', password: ADMIN_PASSWORD, database });
      client.on('error', () => undefined);
      try {
        await client.connect();
        return client;
      } catch (error) {
        if (attempt >= START_ATTEMPTS) throw error;
        await delay(START_RETRY_MS);
      }
    }
  };
  return {
    port,
    connect,
    stop: async () => {
      const hasStopped = new Promise((resolve) => server.once('exit', resolve));
      execFileSync(program, [...prefix, join(POSTGRES_BIN, 'pg_ctl'), '-D', data, '-m', 'immediate', 'stop'], {
        stdio: 'ignore',
      });
      await hasStopped;
      await rm(directory, { recursive: true, force: true });
    },
  };
}
