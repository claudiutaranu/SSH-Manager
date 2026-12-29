import { Binary, BSONRegExp, Code, DBRef, Decimal128, Double, Int32, Long, ObjectId, Timestamp } from 'mongodb';

const PLAIN_NAME = /^[A-Za-z_$][\w$]*$/;
export const INDENT = '  ';
const UUID_BYTES = 16;
const HEX_PREVIEW_LENGTH = 64;

function formatLong(value: Long): string {
  const number = value.toNumber();
  return Number.isSafeInteger(number) ? String(number) : `NumberLong("${value.toString()}")`;
}

function formatDate(value: Date): string {
  // Dates outside of what this language knows can be stored too.
  return Number.isNaN(value.getTime()) ? 'ISODate("out of range")' : `ISODate("${value.toISOString()}")`;
}

export function formatBinary(value: Binary, maxLength = HEX_PREVIEW_LENGTH): string {
  if (value.sub_type === Binary.SUBTYPE_UUID && value.length() === UUID_BYTES) {
    return `UUID("${value.toUUID().toHexString()}")`;
  }
  const hex = value.toString('hex');
  const text = hex.length > maxLength ? `${hex.slice(0, maxLength)}… (${value.length()} bytes)` : hex;
  // Not BinData, which the shell reads as base64.
  return `HexData(${value.sub_type}, "${text}")`;
}

/** Null for everything that has fields of its own. */
function formatSpecial(value: object): string | null {
  if (value instanceof ObjectId) return `ObjectId("${value.toHexString()}")`;
  if (value instanceof Date) return formatDate(value);
  // Before Long, which it is a kind of.
  if (value instanceof Timestamp) return `Timestamp(${value.t}, ${value.i})`;
  if (value instanceof Long) return formatLong(value);
  if (value instanceof Decimal128) return `NumberDecimal("${value.toString()}")`;
  if (value instanceof Int32 || value instanceof Double) return String(value.value);
  if (value instanceof Binary) return formatBinary(value);
  if (value instanceof BSONRegExp) return `/${value.pattern}/${value.options}`;
  if (value instanceof DBRef) return `DBRef("${value.collection}", ${formatShellText(value.oid)})`;
  if (value instanceof Code) return `Code(${JSON.stringify(value.code)})`;
  // Rare ones, such as MinKey, are named instead of explained.
  if ('_bsontype' in value) return `${String(value._bsontype)}()`;
  return null;
}

type Wrapping = { open: string; close: string; indent: string };

/** Puts each line on its own, one step deeper than the indent. */
export function wrap(lines: readonly string[], { open, close, indent }: Wrapping): string {
  if (lines.length === 0) return `${open}${close}`;
  return `${open}\n${lines.map((line) => `${indent}${INDENT}${line}`).join(',\n')}\n${indent}${close}`;
}

export function formatKey(name: string): string {
  return PLAIN_NAME.test(name) ? name : JSON.stringify(name);
}

/** Writes a value the way the MongoDB shell does, so it can be copied into a filter. */
export function formatShellText(value: unknown, indent = ''): string {
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value !== 'object' || value === null) return String(value);
  const special = formatSpecial(value);
  if (special !== null) return special;
  const deeper = indent + INDENT;
  if (Array.isArray(value)) {
    const items = value.map((item: unknown) => formatShellText(item, deeper));
    return wrap(items, { open: '[', close: ']', indent });
  }
  const fields = Object.entries(value).map(([name, field]) => `${formatKey(name)}: ${formatShellText(field, deeper)}`);
  return wrap(fields, { open: '{', close: '}', indent });
}
