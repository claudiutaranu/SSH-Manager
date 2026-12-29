import type { SqlEngine } from '@shared/database.js';
import { mysqlKindOf } from './mysql-column-kind.js';
import { refuse } from './sql-tokens.js';

const WHOLE_BYTES = /^0x((?:[\da-f]{2})*)$/i;

export function holdsBytes(engine: SqlEngine, type: string): boolean {
  return engine === 'mysql' ? mysqlKindOf(type) === 'bytes' : type === 'bytea';
}

/** Reads what toHexCell writes. Only the first bytes of a long value are shown, and those do not name a row. */
export function toBytes(cell: string): Buffer {
  const [, hex] = WHOLE_BYTES.exec(cell) ?? [];
  return hex === undefined
    ? refuse('This key is not known as a whole, so the row cannot be found.')
    : Buffer.from(hex, 'hex');
}
