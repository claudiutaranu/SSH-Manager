import { Binary, BSON, BSONRegExp, BSONSymbol, Code } from 'mongodb';

import type { StoredValue } from './bson-tree.js';
import { formatBinary, formatKey, formatShellText, INDENT, wrap } from './format-shell-text.js';
import { parseShellText } from './parse-shell-text.js';

type StoredLeaf = Extract<StoredValue, { kind: 'value' }>;

function writeRegExp(pattern: BSONRegExp): string {
  const text = formatShellText(pattern);
  try {
    const again = parseShellText(text);
    if (again instanceof BSONRegExp && again.pattern === pattern.pattern && again.options === pattern.options)
      return text;
  } catch {
    // Other languages know patterns that JavaScript does not, and one with a slash would end too early.
  }
  return `BSONRegExp(${JSON.stringify(pattern.pattern)}, ${JSON.stringify(pattern.options)})`;
}

/**
 * Like on the screen, but nothing is left out. What cannot be read back, such as MinKey(), still tells
 * two different values apart, and can stay in the text as it is.
 */
export function writeLeaf({ value, bytes }: StoredLeaf): string {
  if (value instanceof Binary) return formatBinary(value, Infinity);
  if (value instanceof BSONRegExp) return writeRegExp(value);
  if (value instanceof BSONSymbol) return `BSONSymbol(${JSON.stringify(value.value)})`;
  if (value instanceof Code && value.scope) {
    return `Code(${JSON.stringify(value.code)}, ${BSON.EJSON.stringify(value.scope, { relaxed: false })})`;
  }
  if (value instanceof Date && Number.isNaN(value.getTime())) {
    return `ISODate("out of range: ${bytes.readBigInt64LE()} ms")`;
  }
  return formatShellText(value);
}

/** The whole value as text to edit. */
export function writeEditText(stored: StoredValue, indent = ''): string {
  if (stored.kind === 'value') return writeLeaf(stored);
  const deeper = indent + INDENT;
  if (stored.kind === 'list') {
    const items = stored.items.map((item) => writeEditText(item, deeper));
    return wrap(items, { open: '[', close: ']', indent });
  }
  const fields = stored.fields.map(({ name, value }) => `${formatKey(name)}: ${writeEditText(value, deeper)}`);
  return wrap(fields, { open: '{', close: '}', indent });
}
