import type { DatabaseCell, TableName } from '@shared/database.js';
import type { EditableColumn, EditableTable, EditObstacle } from '@shared/database-changes.js';
import { toSqlName } from '@shared/sql-names.js';
import { AppError } from '../../../app-error.js';
import type { Ask } from '../dialect.js';
import { mysqlDialect } from '../mysql-dialect.js';
import { toReadRows, type ReadRows } from './ask-server.js';
import { findDependents, findFollowers, type DependentLink } from './dependents.js';
import { mysqlKindOf } from './mysql-column-kind.js';
import { toHexLiteral } from './mysql-session.js';
import { hasKeepingTrigger } from './mysql-undo-check.js';

const LINKS = `
  SELECT CONSTRAINT_SCHEMA, TABLE_NAME, UNIQUE_CONSTRAINT_SCHEMA, REFERENCED_TABLE_NAME, DELETE_RULE
  FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE DELETE_RULE IN ('CASCADE', 'SET NULL', 'SET DEFAULT')
  ORDER BY CONSTRAINT_SCHEMA, TABLE_NAME, CONSTRAINT_NAME`;

const FOLLOWING_LINKS = `
  SELECT r.CONSTRAINT_SCHEMA, r.TABLE_NAME, r.UNIQUE_CONSTRAINT_SCHEMA, r.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME
  FROM information_schema.REFERENTIAL_CONSTRAINTS r
  JOIN information_schema.KEY_COLUMN_USAGE k ON k.CONSTRAINT_SCHEMA = r.CONSTRAINT_SCHEMA
    AND k.CONSTRAINT_NAME = r.CONSTRAINT_NAME AND k.TABLE_NAME = r.TABLE_NAME
  WHERE r.UPDATE_RULE IN ('CASCADE', 'SET NULL', 'SET DEFAULT')
  ORDER BY r.CONSTRAINT_SCHEMA, r.TABLE_NAME, r.CONSTRAINT_NAME, k.ORDINAL_POSITION`;

function readColumns({ columns, rows }: Awaited<ReturnType<Ask>>, primaryKey: readonly string[]): EditableColumn[] {
  const cellOf = (row: DatabaseCell[], name: string): DatabaseCell =>
    row[columns.findIndex((column) => column.name === name)] ?? null;
  return rows.map((row) => {
    const name = cellOf(row, 'Field') ?? '';
    const type = cellOf(row, 'Type') ?? '';
    const extra = cellOf(row, 'Extra') ?? '';
    const isNullable = cellOf(row, 'Null') === 'YES';
    // MySQL also says DEFAULT_GENERATED, about a default that is worked out.
    const isGenerated = /\b(?:VIRTUAL|STORED|PERSISTENT)\b/i.test(extra);
    const isFilledIn = isGenerated || /auto_increment/i.test(extra) || cellOf(row, 'Default') !== null;
    return {
      name,
      type,
      isPrimary: primaryKey.includes(name),
      isNullable,
      hasDefault: isNullable || isFilledIn,
      isEditable: !isGenerated && !['bytes', 'unusable'].includes(mysqlKindOf(type)),
    };
  });
}

async function findObstacle(readRows: ReadRows, name: TableName, hasKey: boolean): Promise<EditObstacle | null> {
  const rows = await readRows(`
    SELECT t.TABLE_NAME, t.TABLE_TYPE, e.TRANSACTIONS FROM information_schema.TABLES t
    LEFT JOIN information_schema.ENGINES e ON e.ENGINE = t.ENGINE
    WHERE t.TABLE_SCHEMA = ${toHexLiteral(name.database)} AND t.TABLE_NAME = ${toHexLiteral(name.table)}`);
  const [, type, transactions] = rows.find(([table]) => table === name.table) ?? [];
  if (type?.includes('VIEW') === true) return 'view';
  if (transactions !== 'YES' || (await hasKeepingTrigger(readRows, name))) return 'no-transactions';
  return hasKey ? null : 'no-primary-key';
}

export async function readMysqlTable(ask: Ask, name: TableName): Promise<EditableTable> {
  const readRows = toReadRows(ask);
  const primaryKey = await mysqlDialect.primaryKey(ask, name);
  const columns = readColumns(await ask(`SHOW COLUMNS FROM ${toSqlName('mysql', name)}`), primaryKey);
  if (columns.length === 0) throw new AppError('DATABASE_FAILED', `The table ${name.table} was not found`);
  const listed = (schema: DatabaseCell | undefined, table: DatabaseCell | undefined): string =>
    schema === name.database ? (table ?? '') : `${schema ?? ''}.${table ?? ''}`;
  const links = (await readRows(LINKS)).map(([schema, table, targetSchema, target, rule]): DependentLink => ({
    table: listed(schema, table),
    target: listed(targetSchema, target),
    effect: rule === 'CASCADE' ? 'delete' : 'unlink',
  }));
  const following = (await readRows(FOLLOWING_LINKS)).map(([schema, table, targetSchema, target, column]) => ({
    table: listed(schema, table),
    target: listed(targetSchema, target),
    column: column ?? '',
  }));
  return {
    columns,
    obstacle: await findObstacle(readRows, name, primaryKey.length > 0),
    dependents: findDependents(name.table, links),
    followers: findFollowers(name.table, following),
  };
}
