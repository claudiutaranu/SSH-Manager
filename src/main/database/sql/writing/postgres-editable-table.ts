import type { TableName } from '@shared/database.js';
import type { EditableTable, EditObstacle } from '@shared/database-changes.js';
import { AppError } from '../../../app-error.js';
import type { Ask } from '../dialect.js';
import { idOf, listedName } from '../postgres-dialect.js';
import { toReadRows } from './ask-server.js';
import { findDependents, findFollowers } from './dependents.js';

/** Bytes, and what an extension draws on a map. A generated column exists since version 12. */
const COLUMNS = (table: string): string => `
  WITH RECURSIVE types AS (
    SELECT a.attnum, a.atttypid AS id FROM pg_attribute a
    WHERE a.attrelid = ${table} AND a.attnum > 0 AND NOT a.attisdropped
    UNION ALL
    SELECT types.attnum, t.typbasetype FROM types JOIN pg_type t ON t.oid = types.id WHERE t.typtype = 'd'
  )
  SELECT a.attname, format_type(a.atttypid, a.atttypmod),
    EXISTS (SELECT FROM pg_index i JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k (attnum, position) ON true
      WHERE i.indrelid = a.attrelid AND i.indisprimary AND k.attnum = a.attnum AND k.position <= i.indnkeyatts),
    NOT a.attnotnull AND NOT EXISTS (SELECT FROM types JOIN pg_type t ON t.oid = types.id
      WHERE types.attnum = a.attnum AND t.typnotnull),
    a.atthasdef OR a.attidentity <> '' OR EXISTS (SELECT FROM types JOIN pg_type t ON t.oid = types.id
      WHERE types.attnum = a.attnum AND t.typdefault IS NOT NULL),
    a.attidentity <> 'a' AND COALESCE(to_jsonb(a) ->> 'attgenerated', '') = ''
      AND NOT EXISTS (SELECT FROM types JOIN pg_type t ON t.oid = types.id
        WHERE types.attnum = a.attnum AND t.typname IN ('bytea', 'bit', 'varbit', 'geometry', 'geography', 'raster'))
  FROM pg_attribute a
  WHERE a.attrelid = ${table} AND a.attnum > 0 AND NOT a.attisdropped
  ORDER BY a.attnum`;

/** The parts of a partitioned table repeat its foreign keys, so they are left out. */
const LINKS = `
  SELECT ${listedName('n.nspname', 'c.relname')}, ${listedName('tn.nspname', 't.relname')}, f.confdeltype
  FROM pg_constraint f
  JOIN pg_class c ON c.oid = f.conrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_class t ON t.oid = f.confrelid
  JOIN pg_namespace tn ON tn.oid = t.relnamespace
  WHERE f.contype = 'f' AND f.confdeltype IN ('c', 'n', 'd') AND (f.conparentid = 0 OR NOT c.relispartition)
  ORDER BY n.nspname, c.relname, f.conname`;

const FOLLOWING_LINKS = `
  SELECT ${listedName('n.nspname', 'c.relname')}, ${listedName('tn.nspname', 't.relname')}, a.attname
  FROM pg_constraint f
  JOIN pg_class c ON c.oid = f.conrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_class t ON t.oid = f.confrelid
  JOIN pg_namespace tn ON tn.oid = t.relnamespace
  JOIN pg_attribute a ON a.attrelid = f.confrelid AND a.attnum = ANY (f.confkey)
  WHERE f.contype = 'f' AND f.confupdtype IN ('c', 'n', 'd') AND (f.conparentid = 0 OR NOT c.relispartition)
  ORDER BY n.nspname, c.relname, f.conname, a.attnum`;

export async function readPostgresTable(ask: Ask, name: TableName): Promise<EditableTable> {
  const readRows = toReadRows(ask);
  const table = idOf(name);
  const [[kind, listed] = []] = await readRows(`
    SELECT c.relkind, ${listedName('n.nspname', 'c.relname')}
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = ${table}`);
  if (!kind || !listed) throw new AppError('DATABASE_FAILED', `The table ${name.table} was not found`);
  const columns = (await readRows(COLUMNS(table))).map(
    ([column, type, isPrimary, isNullable, hasDefault, isEditable]) => ({
      name: column ?? '',
      type: type ?? '',
      isPrimary: isPrimary === 't',
      isNullable: isNullable === 't',
      hasDefault: hasDefault === 't' || isNullable === 't',
      isEditable: isEditable === 't',
    }),
  );
  const hasKey = columns.some(({ isPrimary }) => isPrimary);
  const withoutKey: EditObstacle | null = hasKey ? null : 'no-primary-key';
  const links = (await readRows(LINKS)).map(([from, target, effect]) => ({
    table: from ?? '',
    target: target ?? '',
    effect: effect === 'c' ? ('delete' as const) : ('unlink' as const),
  }));
  const following = (await readRows(FOLLOWING_LINKS)).map(([from, target, column]) => ({
    table: from ?? '',
    target: target ?? '',
    column: column ?? '',
  }));
  return {
    columns,
    obstacle: ['v', 'm'].includes(kind) ? 'view' : withoutKey,
    dependents: findDependents(listed, links),
    followers: findFollowers(listed, following),
  };
}
