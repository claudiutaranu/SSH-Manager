import type { FieldPacket } from 'mysql2';
import { Types } from 'mysql2';

import type { DatabaseCell, DatabaseColumn } from '@shared/database.js';
import { toHexCell } from './hex-cell.js';

const BINARY_CHARSET = 63;
const NUMBERS = new Set<number | undefined>([
  Types.TINY,
  Types.SHORT,
  Types.INT24,
  Types.LONG,
  Types.LONGLONG,
  Types.FLOAT,
  Types.DOUBLE,
  Types.DECIMAL,
  Types.NEWDECIMAL,
  Types.YEAR,
]);
/** Marked as binary by the server only when they hold bytes instead of text. */
const TEXT_OR_BYTES = new Set<number | undefined>([
  Types.VARCHAR,
  Types.VAR_STRING,
  Types.STRING,
  Types.TINY_BLOB,
  Types.BLOB,
  Types.MEDIUM_BLOB,
  Types.LONG_BLOB,
]);
const ALWAYS_BYTES = new Set<number | undefined>([Types.BIT, Types.GEOMETRY, Types.VECTOR]);

type ResultColumn = DatabaseColumn & { isBinary: boolean };

export function toColumn({ name, columnType, characterSet }: FieldPacket): ResultColumn {
  const holdsBytes = characterSet === BINARY_CHARSET && TEXT_OR_BYTES.has(columnType);
  return { name, isNumber: NUMBERS.has(columnType), isBinary: holdsBytes || ALWAYS_BYTES.has(columnType) };
}

type CellOptions = { isBinary: boolean; isWhole: boolean };

/** Values are shown exactly as the server writes them, so no date or large number is changed on the way. */
export function toCell(value: unknown, { isBinary, isWhole }: CellOptions): DatabaseCell {
  if (!Buffer.isBuffer(value)) return null;
  if (!isBinary) return value.toString('utf8');
  return toHexCell(value.toString('hex'), isWhole);
}
