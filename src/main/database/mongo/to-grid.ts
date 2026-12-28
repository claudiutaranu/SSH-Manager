import { Decimal128, Long, ObjectId, type Document } from 'mongodb';

import type { DatabaseCell, DocumentPage } from '@shared/database.js';
import { formatShellText } from './format-shell-text.js';

/** A field that a document does not have. Null is a value, and shown as such. */
const MISSING = '';

function isNumber(value: unknown): boolean {
  return typeof value === 'number' || value instanceof Long || value instanceof Decimal128;
}

/** Plainer than in the shell, because a column holds mostly one kind of value. */
function toCell(value: unknown): DatabaseCell {
  if (value === undefined) return MISSING;
  if (value === null) return null;
  if (typeof value === 'string') return value;
  if (value instanceof ObjectId) return value.toHexString();
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString();
  if (value instanceof Long || value instanceof Decimal128) return value.toString();
  return formatShellText(value);
}

/** Lays documents out as rows. Their fields become columns, in the order in which they first appear. */
export function toGrid(documents: readonly Document[], shorten: (text: string) => string): DocumentPage['grid'] {
  const rows = documents.map((document) => new Map(Object.entries<unknown>(document)));
  const names = [...new Set(rows.flatMap((row) => [...row.keys()]))];
  return {
    columns: names.map((name) => {
      const values = rows.map((row) => row.get(name)).filter((value) => value !== undefined && value !== null);
      return { name, isNumber: values.length > 0 && values.every(isNumber) };
    }),
    rows: rows.map((row) =>
      names.map((name) => {
        const cell = toCell(row.get(name));
        return cell === null ? null : shorten(cell);
      }),
    ),
  };
}
