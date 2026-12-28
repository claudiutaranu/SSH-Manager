import type { DatabaseResult } from '@shared/database.js';
import { quoteName, toSqlName } from '@shared/sql-names.js';
import { firstCells, MAX_COLUMNS, type Dialect } from './dialect.js';

/** They describe the server itself. Queries can still read them by name. */
const SYSTEM_DATABASES = new Set(['information_schema', 'performance_schema', 'mysql', 'sys']);
const COLUMN_DETAILS = ['Field', 'Type', 'Null', 'Key', 'Default', 'Extra', 'Comment'];
const INDEX_DETAILS = ['Key_name', 'Column_name', 'Non_unique', 'Index_type', 'Cardinality'];

/** Views are left out, because nothing can point to them. */
const SCHEMA_COLUMNS = `
  SELECT c.TABLE_NAME, c.COLUMN_NAME, c.COLUMN_TYPE, c.COLUMN_KEY
  FROM information_schema.COLUMNS c
  JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
  WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE'
  ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`;
const SCHEMA_FOREIGN_KEYS = `
  SELECT TABLE_NAME, CONSTRAINT_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
  FROM information_schema.KEY_COLUMN_USAGE
  WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_SCHEMA = DATABASE()
  ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`;

/** The servers describe a table with more than is useful here, and each in its own order. */
function pick(result: DatabaseResult, names: readonly string[]): DatabaseResult {
  const indexes = names
    .map((name) => result.columns.findIndex((column) => column.name === name))
    .filter((index) => index >= 0);
  return {
    ...result,
    columns: indexes.flatMap((index) => result.columns[index] ?? []),
    rows: result.rows.map((row) => indexes.map((index) => row[index] ?? null)),
  };
}

export const mysqlDialect: Dialect = {
  overview: async (ask) => {
    const [version = ''] = firstCells(await ask('SELECT VERSION()'));
    const names = firstCells(await ask('SHOW DATABASES', Number.POSITIVE_INFINITY));
    return { version, databases: names.filter((name) => !SYSTEM_DATABASES.has(name.toLowerCase())) };
  },

  tables: async (ask, database) => {
    const status = await ask(`SHOW TABLE STATUS FROM ${quoteName('mysql', database)}`, Number.POSITIVE_INFINITY);
    return pick(status, ['Name', 'Comment', 'Rows']).rows.map(([name, comment, count]) => {
      const isView = comment === 'VIEW';
      return { name: name ?? '', isView, rowCount: isView || !count ? null : Number(count) };
    });
  },

  primaryKey: async (ask, name) => {
    const index = await ask(`SHOW INDEX FROM ${toSqlName('mysql', name)} WHERE Key_name = 'PRIMARY'`);
    return firstCells(pick(index, ['Column_name']));
  },

  wholeRow: async (ask, name) => {
    const columns = await ask(`SHOW COLUMNS FROM ${toSqlName('mysql', name)}`, MAX_COLUMNS);
    return firstCells(pick(columns, ['Field'])).map((column) => quoteName('mysql', column));
  },

  structure: async (ask, name) => ({
    columns: pick(await ask(`SHOW FULL COLUMNS FROM ${toSqlName('mysql', name)}`, MAX_COLUMNS), COLUMN_DETAILS),
    indexes: pick(await ask(`SHOW INDEX FROM ${toSqlName('mysql', name)}`, MAX_COLUMNS), INDEX_DETAILS),
  }),

  schemaColumns: SCHEMA_COLUMNS,
  schemaForeignKeys: SCHEMA_FOREIGN_KEYS,
};
