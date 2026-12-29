import type { TableName } from '@shared/database.js';
import { toSqlName } from '@shared/sql-names.js';
import { firstCells, MAX_COLUMNS, PAGE_ALIAS, type Dialect } from './dialect.js';

/** Tables, partitioned and foreign ones included, and both kinds of views. */
const LISTED_KINDS = `('r', 'p', 'f', 'v', 'm')`;
const VIEW_KINDS = `('v', 'm')`;
const TABLE_KINDS = `('r', 'p', 'f')`;
const NOT_SYSTEM = `n.nspname NOT LIKE 'pg\\_%' AND n.nspname <> 'information_schema'`;

function quoteInSql(expression: string): string {
  return `'"' || replace(${expression}, '"', '""') || '"'`;
}

/** The name under which a table is listed. See toSqlName, which reads it. */
export function listedName(schema: string, table: string): string {
  return `CASE
    WHEN ${table} ~ '[."]' OR ${schema} ~ '[."]' THEN ${quoteInSql(schema)} || '.' || ${quoteInSql(table)}
    WHEN ${schema} = 'public' THEN ${table}::text
    ELSE ${schema} || '.' || ${table}
  END`;
}

/** The number under which the server knows a table. */
export function idOf(name: TableName): string {
  return `to_regclass('${toSqlName('postgresql', name).replaceAll("'", "''")}')`;
}

export const postgresDialect: Dialect = {
  overview: async (ask) => {
    const [version = ''] = firstCells(await ask('SHOW server_version'));
    // The one from the login comes first, and "postgres" last, because it is usually empty.
    const names = await ask(
      `
      SELECT datname FROM pg_database
      WHERE datallowconn AND NOT datistemplate AND has_database_privilege(oid, 'CONNECT')
      ORDER BY datname = 'postgres', datname <> current_database(), datname`,
      Number.POSITIVE_INFINITY,
    );
    return { version, databases: firstCells(names) };
  },

  tables: async (ask) => {
    const { rows } = await ask(
      `
      SELECT ${listedName('n.nspname', 'c.relname')}, c.relkind IN ${VIEW_KINDS}, c.reltuples::bigint
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ${LISTED_KINDS} AND ${NOT_SYSTEM}
      ORDER BY n.nspname <> 'public', n.nspname, c.relname`,
      Number.POSITIVE_INFINITY,
    );
    return rows.map(([name, isViewText, count]) => {
      const isView = isViewText === 't';
      const rowCount = Number(count);
      // Negative until the server has counted for the first time.
      return { name: name ?? '', isView, rowCount: isView || rowCount < 0 ? null : rowCount };
    });
  },

  primaryKey: async (ask, name) =>
    firstCells(
      await ask(`
      SELECT a.attname
      FROM pg_index i
      JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k (attnum, position) ON true
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
      WHERE i.indisprimary AND i.indrelid = ${idOf(name)}
      ORDER BY k.position`),
    ),

  // As text, because not every type has an order of its own.
  wholeRow: () => Promise.resolve([`(${PAGE_ALIAS}.*)::text`]),

  structure: async (ask, name) => ({
    columns: await ask(
      `
      SELECT a.attname AS "Field", format_type(a.atttypid, a.atttypmod) AS "Type",
        CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS "Null",
        pg_get_expr(d.adbin, d.adrelid) AS "Default",
        CASE WHEN a.attidentity <> '' THEN 'identity' ELSE '' END AS "Extra",
        col_description(a.attrelid, a.attnum) AS "Comment"
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid = ${idOf(name)} AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY a.attnum`,
      MAX_COLUMNS,
    ),
    indexes: await ask(
      `
      SELECT c.relname AS "Name",
        CASE WHEN i.indisprimary THEN 'primary' WHEN i.indisunique THEN 'unique' ELSE '' END AS "Kind",
        pg_get_indexdef(i.indexrelid) AS "Definition"
      FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      WHERE i.indrelid = ${idOf(name)}
      ORDER BY NOT i.indisprimary, c.relname`,
      MAX_COLUMNS,
    ),
  }),

  // The parts of a partitioned table are left out: they repeat the columns and keys of the whole.
  schemaColumns: `
    SELECT ${listedName('n.nspname', 'c.relname')}, a.attname, format_type(a.atttypid, a.atttypmod),
      CASE
        WHEN EXISTS (SELECT FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey))
          THEN 'PRI'
        WHEN EXISTS (SELECT FROM pg_index i WHERE i.indrelid = c.oid AND i.indisunique AND i.indpred IS NULL
          AND i.indnkeyatts = 1 AND i.indkey[0] = a.attnum) THEN 'UNI'
        ELSE ''
      END
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
    WHERE c.relkind IN ${TABLE_KINDS} AND NOT c.relispartition AND ${NOT_SYSTEM}
    ORDER BY n.nspname <> 'public', n.nspname, c.relname, a.attnum`,

  schemaForeignKeys: `
    SELECT ${listedName('n.nspname', 'c.relname')}, f.conname, a.attname,
      ${listedName('tn.nspname', 't.relname')}, ta.attname
    FROM pg_constraint f
    JOIN pg_class c ON c.oid = f.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_class t ON t.oid = f.confrelid
    JOIN pg_namespace tn ON tn.oid = t.relnamespace
    JOIN LATERAL unnest(f.conkey, f.confkey) WITH ORDINALITY AS k (attnum, target, position) ON true
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
    JOIN pg_attribute ta ON ta.attrelid = t.oid AND ta.attnum = k.target
    WHERE f.contype = 'f' AND f.conparentid = 0
    ORDER BY n.nspname, c.relname, f.conname, k.position`,
};
