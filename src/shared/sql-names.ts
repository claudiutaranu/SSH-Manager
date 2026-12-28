import type { SqlEngine, TableName } from './database.js';

const POSTGRES_DEFAULT_SCHEMA = 'public';
/** A name that is written in full already: "schema"."table". */
const POSTGRES_FULL_NAME = /^"(?:[^"]|"")+"\."(?:[^"]|"")+"$/;

/** Writes a name so that no letter in it can end it early. */
export function quoteName(engine: SqlEngine, name: string): string {
  return engine === 'mysql' ? `\`${name.replaceAll('`', '``')}\`` : `"${name.replaceAll('"', '""')}"`;
}

/**
 * How a query calls a table. In PostgreSQL tables live in schemas. Those outside "public" are listed
 * as "schema.table", and the few with a dot or a quote in their name are listed in full.
 */
export function toSqlName(engine: SqlEngine, { database, table }: TableName): string {
  if (engine === 'mysql') return `${quoteName(engine, database)}.${quoteName(engine, table)}`;
  if (POSTGRES_FULL_NAME.test(table)) return table;
  const dot = table.indexOf('.');
  const [schema, name] = dot < 0 ? [POSTGRES_DEFAULT_SCHEMA, table] : [table.slice(0, dot), table.slice(dot + 1)];
  return `${quoteName(engine, schema)}.${quoteName(engine, name)}`;
}
