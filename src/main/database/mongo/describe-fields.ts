import { Binary, Decimal128, Long, ObjectId, type Document } from 'mongodb';

/** `types` holds what was found, such as "string", or "objectId[]" for a list. */
export type FieldSummary = { path: string; types: string[]; documentCount: number };

const MAX_DEPTH = 3;
const MAX_LIST_ITEMS = 20;

function typeOf(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (value instanceof ObjectId) return 'objectId';
  if (value instanceof Date) return 'date';
  if (value instanceof Decimal128) return 'decimal';
  if (value instanceof Long) return 'number';
  if (value instanceof Binary) return 'binary';
  if (Array.isArray(value)) {
    const types = new Set(value.slice(0, MAX_LIST_ITEMS).map(typeOf));
    return types.size === 1 ? `${[...types].join('')}[]` : 'list';
  }
  if (typeof value !== 'object') return typeof value;
  return '_bsontype' in value ? String(value._bsontype).toLowerCase() : 'object';
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

/** Documents need not look alike, so this tells what a sample of them holds, in order of appearance. */
export function describeFields(documents: readonly Document[]): FieldSummary[] {
  const found = new Map<string, { types: Set<string>; documentCount: number }>();
  const visit = (document: object, prefix: string, depth: number): void => {
    for (const [name, value] of Object.entries<unknown>({ ...document })) {
      const path = `${prefix}${name}`;
      const field = found.get(path) ?? { types: new Set<string>(), documentCount: 0 };
      const type = typeOf(value);
      found.set(path, { types: field.types.add(type), documentCount: field.documentCount + 1 });
      if (type === 'object' && isObject(value) && depth < MAX_DEPTH) visit(value, `${path}.`, depth + 1);
    }
  };
  for (const document of documents) visit(document, '', 1);
  return [...found].map(([path, { types, documentCount }]) => ({ path, types: [...types], documentCount }));
}
