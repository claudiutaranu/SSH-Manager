import { Decimal128, Double, Int32, Long } from 'mongodb';

import { AppError } from '../../app-error.js';
import {
  BSON_TYPE,
  isSame,
  joinDocument,
  joinList,
  toStored,
  type StoredDocument,
  type StoredField,
  type StoredValue,
} from './bson-tree.js';
import { writeLeaf } from './edit-text.js';
import type { PlainNumber, TypedDocument, TypedValue } from './parse-shell-tree.js';

type TypedList = Extract<TypedValue, { kind: 'list' }>;
type Original = StoredValue | undefined;

const MAX_INT = 2 ** 31;
const MAX_LONG = 2 ** 63;
const NUMBER_TYPES = new Set<number>([BSON_TYPE.double, BSON_TYPE.int, BSON_TYPE.long, BSON_TYPE.decimal]);
/** How often a changed item may be compared with those that it could have been. */
const MAX_COMPARISONS = 20_000;

/** Equal for values that look the same in the text. */
function keyOf(value: TypedValue | StoredValue): string {
  if (value.kind === 'document') {
    return `{${value.fields.map((field) => `${JSON.stringify(field.name)}:${keyOf(field.value)}`).join()}}`;
  }
  if (value.kind === 'list') return `[${value.items.map(keyOf).join()}]`;
  return 'text' in value ? value.text : writeLeaf(value);
}

function toNumber({ value, text }: PlainNumber, original: Original): unknown {
  const isInt = Number.isInteger(value) && value >= -MAX_INT && value < MAX_INT;
  switch (original?.type) {
    case BSON_TYPE.double:
      return new Double(value);
    case BSON_TYPE.decimal:
      return Decimal128.fromString(text);
    case BSON_TYPE.long:
    case BSON_TYPE.int:
      if (isInt && original.type === BSON_TYPE.int) return new Int32(value);
      return Number.isInteger(value) && Math.abs(value) < MAX_LONG ? Long.fromNumber(value) : new Double(value);
    default:
      // As the MongoDB shell does it.
      return isInt && !Object.is(value, -0) ? new Int32(value) : new Double(value);
  }
}

function refuseToGuess(): AppError {
  return new AppError(
    'DATABASE_CHANGE_REFUSED',
    'Too much of a list or an object changed at once to tell which numbers keep their type. ' +
      'Nothing was saved. Do it in two steps: first remove or add, then change values',
  );
}

/** Fails when it matters which of the originals it was. */
function rebuildFromOneOf(typed: TypedValue, originals: readonly StoredValue[]): StoredValue {
  const [first, ...others] = originals;
  const result = rebuild(typed, first);
  if (others.length === 0) return result;
  if (others.every((original) => isSame(rebuild(typed, original), result))) return result;
  throw refuseToGuess();
}

/** By how they look. The variants look the same, but are stored differently. */
function groupByKey(values: readonly StoredValue[]): Map<string, { count: number; variants: StoredValue[] }> {
  const groups = new Map<string, { count: number; variants: StoredValue[] }>();
  for (const value of values) {
    const key = keyOf(value);
    const group = groups.get(key) ?? { count: 0, variants: [] };
    group.count += 1;
    if (!group.variants.some((variant) => isSame(variant, value))) group.variants.push(value);
    groups.set(key, group);
  }
  return groups;
}

/** How many fields look the same in both. */
function likenessOf(typed: TypedValue, stored: StoredValue): number {
  if (typed.kind !== 'document' || stored.kind !== 'document') return 0;
  const keys = new Map(stored.fields.map(({ name, value }) => [name, keyOf(value)]));
  return typed.fields.filter(({ name, value }) => keys.get(name) === keyOf(value)).length;
}

/** A new item of a list in which all numbers are of one type gets that type. */
function findNumberPattern(items: readonly StoredValue[]): StoredValue[] {
  const [first] = items;
  const isUniform = first && NUMBER_TYPES.has(first.type) && items.every(({ type }) => type === first.type);
  return isUniform ? [first] : [];
}

/** Only the type of a single value matters for what is typed instead of it. */
function withoutRepeatedTypes(typed: TypedValue, originals: readonly StoredValue[]): StoredValue[] {
  if (typed.kind !== 'value') return [...originals];
  return [...new Map(originals.map((original) => [original.type, original])).values()];
}

/** The place in a list says little, because one item more or less moves all others. */
function rebuildList({ items }: TypedList, original: Original): StoredValue[] {
  if (original?.kind !== 'list') return items.map((item) => rebuild(item, undefined));
  const known = groupByKey(original.items);
  const keys = items.map(keyOf);
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  const goneGroups = [...known].filter(([key, { count }]) => count > (counts.get(key) ?? 0));
  const goneKeys = new Set(goneGroups.map(([key]) => key));
  const gone = goneGroups.flatMap(([, { variants }]) => variants);
  const originalKeys = items.length === original.items.length ? original.items.map(keyOf) : [];
  const pattern = findNumberPattern(original.items);
  const changedCount = keys.filter((key) => !known.has(key)).length;
  if (changedCount * gone.length > MAX_COMPARISONS && items.some(({ kind }) => kind !== 'value')) {
    throw new AppError('DATABASE_CHANGE_REFUSED', 'Too many items of one list changed. Do it in smaller steps');
  }

  return items.map((item, index) => {
    const key = keys[index] ?? '';
    const originalKey = originalKeys[index];
    const before = originalKey === undefined ? undefined : original.items[index];
    if (before && originalKey === key) return before;
    const [same, ...variants] = known.get(key)?.variants ?? [];
    if (variants.length > 0) throw refuseToGuess();
    if (same) return same;
    if (before && originalKey !== undefined && goneKeys.has(originalKey)) {
      const likeness = likenessOf(item, before);
      const closer = item.kind === 'document' ? gone.filter((other) => likenessOf(item, other) > likeness) : [];
      return rebuildFromOneOf(item, [before, ...closer]);
    }
    return rebuildFromOneOf(item, gone.length > 0 ? withoutRepeatedTypes(item, gone) : pattern);
  });
}

export function rebuildDocument({ fields }: TypedDocument, originals: readonly StoredField[]): StoredDocument {
  const known = new Map(originals.map(({ name, value }) => [name, value]));
  const names = new Set(fields.map(({ name }) => name));
  const gone = groupByKey(originals.filter(({ name }) => !names.has(name)).map(({ value }) => value));
  return joinDocument(
    fields.map(({ name, value }) => {
      const original = known.get(name);
      // With another name, but the same value, it was renamed.
      const candidates = original ? [original] : (gone.get(keyOf(value))?.variants ?? []);
      return { name, value: rebuildFromOneOf(value, candidates) };
    }),
  );
}

/**
 * What to store for a typed value. Whatever looks as before stays exactly as it was, and a number
 * that was changed keeps its type when it fits.
 */
function rebuild(typed: TypedValue, original: Original): StoredValue {
  if (typed.kind === 'document') {
    return rebuildDocument(typed, original?.kind === 'document' ? original.fields : []);
  }
  if (typed.kind === 'list') return joinList(rebuildList(typed, original));
  if (original?.kind === 'value' && typed.text === writeLeaf(original)) return original;
  const number = typed.readNumber();
  return toStored(number ? toNumber(number, original) : typed.read());
}
