import type { DatabaseCell, DatabaseSchema, SchemaRelation, SchemaTable } from '@shared/database.js';
import type { Dialect } from './dialect.js';
import { guessRelations } from '../guess-relations.js';

type ReadRows = (sql: string) => Promise<DatabaseCell[][]>;

/** Reads the tables of the current database and how they point to each other. */
export async function readSchema(
  readRows: ReadRows,
  { schemaColumns, schemaForeignKeys }: Pick<Dialect, 'schemaColumns' | 'schemaForeignKeys'>,
): Promise<DatabaseSchema> {
  const tables = new Map<string, SchemaTable>();
  const uniqueColumns = new Set<string>();
  for (const [table, name, type, key] of await readRows(schemaColumns)) {
    if (!table || !name) continue;
    const { columns } = tables.get(table) ?? { columns: [] };
    tables.set(table, { name: table, columns: [...columns, { name, type: type ?? '', isPrimary: key === 'PRI' }] });
    if (key === 'UNI') uniqueColumns.add(`${table}.${name}`);
  }

  const isUnique = (table: string, column: string): boolean => {
    const primaryKey = tables.get(table)?.columns.filter(({ isPrimary }) => isPrimary) ?? [];
    return uniqueColumns.has(`${table}.${column}`) || (primaryKey.length === 1 && primaryKey[0]?.name === column);
  };
  const relations = new Map<string, SchemaRelation>();
  for (const [table, constraint, column, targetTable, targetColumn] of await readRows(schemaForeignKeys)) {
    if (!table || !constraint || !column || !targetTable || !targetColumn) continue;
    // A foreign key over several columns comes as one row for each of them.
    const id = JSON.stringify([table, constraint]);
    const { columns, targetColumns } = relations.get(id) ?? { columns: [], targetColumns: [] };
    relations.set(id, {
      table,
      columns: [...columns, column],
      targetTable,
      targetColumns: [...targetColumns, targetColumn],
      isOneToOne: columns.length === 0 && isUnique(table, column),
      isGuessed: false,
    });
  }

  const found = [...tables.values()];
  const known = [...relations.values()];
  return { tables: found, relations: [...known, ...guessRelations(found, known)] };
}
