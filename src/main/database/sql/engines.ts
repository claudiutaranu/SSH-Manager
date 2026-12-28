import type { SqlEngine } from '@shared/database.js';
import type { Connect } from './database-client.js';
import type { Dialect } from './dialect.js';
import { mysqlDialect } from './mysql-dialect.js';
import { connectToMysql } from './mysql-driver.js';
import { postgresDialect } from './postgres-dialect.js';
import { connectToPostgres } from './postgres-driver.js';

export const ENGINES: Record<SqlEngine, { connect: Connect; dialect: Dialect }> = {
  mysql: { connect: connectToMysql, dialect: mysqlDialect },
  postgresql: { connect: connectToPostgres, dialect: postgresDialect },
};
