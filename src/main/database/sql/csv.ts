import type { DatabaseCell } from '@shared/database.js';

/** Tells Excel that the text is UTF-8. Without it, letters such as "ș" come out wrong. */
export const BYTE_ORDER_MARK = '\uFEFF';
const NEEDS_QUOTES = /[",\r\n]/;

export function toCsvLine(cells: readonly DatabaseCell[]): string {
  const values = cells.map((cell) => {
    const text = cell ?? '';
    return NEEDS_QUOTES.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  });
  return `${values.join(',')}\r\n`;
}
