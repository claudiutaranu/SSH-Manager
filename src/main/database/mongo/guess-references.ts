import type { SchemaRelation } from '@shared/database.js';
import { pluralsOf } from '../guess-relations.js';
import type { FieldSummary } from './describe-fields.js';

const ID = '_id';
const REFERENCE_TYPES = new Set(['objectId', 'objectId[]']);
/** "userId", "user_id", "userIds" and plain "user" all mean the same. */
const ID_ENDING = /_?ids?$/i;

function simplify(name: string): string {
  return name.toLowerCase().replaceAll(/[-_]/g, '');
}

/**
 * MongoDB does not know relations. A field that holds an ObjectId, and is named after a
 * collection, most likely points to it.
 */
export function guessReferences(collections: ReadonlyMap<string, readonly FieldSummary[]>): SchemaRelation[] {
  const byName = new Map([...collections.keys()].map((name) => [simplify(name), name]));
  return [...collections].flatMap(([table, fields]) =>
    fields.flatMap(({ path, types }): SchemaRelation[] => {
      const name = path.split('.').at(-1) ?? path;
      if (path === ID || !types.some((type) => REFERENCE_TYPES.has(type))) return [];
      const target = pluralsOf(simplify(name.replace(ID_ENDING, ''))).flatMap((word) => byName.get(word) ?? [])[0];
      if (target === undefined) return [];
      const relation = { table, columns: [path], targetTable: target, targetColumns: [ID] };
      return [{ ...relation, isOneToOne: false, isGuessed: true }];
    }),
  );
}
