import type { SchemaRelation, SchemaTable } from '@shared/database.js';

/** Too general to tell which table is meant. */
const GENERAL_KEY = 'id';
const REFERENCE = /^(.+)_id$/;
/** Keys such as "name" or "code" are left out: every table can have a column called that. */
const NAMED_KEY = /^id_|_id$/i;

function primaryKeyOf({ columns }: SchemaTable): string[] {
  return columns.filter(({ isPrimary }) => isPrimary).map(({ name }) => name);
}

export function pluralsOf(word: string): string[] {
  return [word, `${word}s`, `${word}es`, word.replace(/y$/, 'ies')];
}

/**
 * Many databases, PrestaShop's among them, have no foreign keys. Two habits still give relations
 * away: "city_id" pointing to "cities.id", and "id_customer" being the key of exactly one table.
 */
export function guessRelations(tables: readonly SchemaTable[], known: readonly SchemaRelation[]): SchemaRelation[] {
  const knownColumns = new Set(known.flatMap(({ table, columns }) => columns.map((name) => `${table}.${name}`)));
  const byName = new Map(tables.map((table) => [table.name.toLowerCase(), table.name]));
  const byGeneralKey = new Set<string>();
  const byOwnKey = new Map<string, string[]>();
  for (const table of tables) {
    const [key, ...others] = primaryKeyOf(table);
    if (key === undefined || others.length > 0) continue;
    if (key === GENERAL_KEY) byGeneralKey.add(table.name);
    else if (NAMED_KEY.test(key)) byOwnKey.set(key, [...(byOwnKey.get(key) ?? []), table.name]);
  }

  const findTarget = (column: string): { table: string; column: string } | null => {
    const owners = byOwnKey.get(column) ?? [];
    if (owners.length === 1 && owners[0] !== undefined) return { table: owners[0], column };
    const word = REFERENCE.exec(column.toLowerCase())?.[1];
    if (word === undefined) return null;
    const named = pluralsOf(word).flatMap((name) => byName.get(name) ?? []);
    const table = named.find((name) => byGeneralKey.has(name));
    return table === undefined ? null : { table, column: GENERAL_KEY };
  };

  return tables.flatMap((table) => {
    const primaryKey = primaryKeyOf(table);
    return table.columns.flatMap(({ name }): SchemaRelation[] => {
      const target = findTarget(name);
      const isOwnKey = target?.table === table.name && target.column === name;
      if (!target || isOwnKey || knownColumns.has(`${table.name}.${name}`)) return [];
      return [
        {
          table: table.name,
          columns: [name],
          targetTable: target.table,
          targetColumns: [target.column],
          isOneToOne: primaryKey.length === 1 && primaryKey[0] === name,
          isGuessed: true,
        },
      ];
    });
  });
}
