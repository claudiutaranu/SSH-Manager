import type { SqlEngine } from '@shared/database.js';

/** Stands for a text or a name in quotes, whose words mean nothing here. */
export const QUOTED = 'quoted';
export type SqlToken = { type: 'word' | 'mark' | typeof QUOTED; text: string };

const WORD = /[\p{L}\p{N}_][\p{L}\p{N}_$]*/uy;
const DOLLAR_TAG = /\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/uy;
const LINE_COMMENT: Record<SqlEngine, RegExp> = { mysql: /#[^\n]*|--(?=\s|$)[^\n]*/y, postgresql: /--[^\n\r]*/y };
/** The server runs what is inside, although it looks like a comment. */
const EXECUTABLE_COMMENT = /\/\*M?!/y;
const SPACE = /\s+/y;
const COMMENT_EDGE = /\/\*|\*\//g;
const COMMENT_EDGE_LENGTH = 2;

function matchAt(pattern: RegExp, sql: string, start: number): string | null {
  pattern.lastIndex = start;
  return pattern.exec(sql)?.[0] ?? null;
}

/** Where the text continues after a quote that opens at `start`. Without an end it is the rest of the text. */
function afterQuote(sql: string, start: number, hasEscapes: boolean): number {
  const quote = sql[start];
  let index = start + 1;
  while (index < sql.length) {
    if (hasEscapes && sql[index] === '\\') index += 2;
    else if (sql[index] !== quote) index += 1;
    // Two of them inside are one that belongs to the text.
    else if (sql[index + 1] === quote) index += 2;
    else return index + 1;
  }
  return sql.length;
}

/** PostgreSQL counts the comments inside of a comment, MySQL ends all of them at the first end. */
function afterComment(sql: string, start: number, engine: SqlEngine): number {
  let depth = 0;
  COMMENT_EDGE.lastIndex = start;
  for (let edge = COMMENT_EDGE.exec(sql); edge !== null; edge = COMMENT_EDGE.exec(sql)) {
    if (edge[0] === '*/') depth -= 1;
    else depth = engine === 'postgresql' ? depth + 1 : 1;
    if (depth === 0) return edge.index + COMMENT_EDGE_LENGTH;
  }
  return sql.length;
}

function afterDollarQuote(sql: string, start: number, tag: string): number {
  const end = sql.indexOf(tag, start + tag.length);
  return end === -1 ? sql.length : end + tag.length;
}

/** The end of what the server skips at this place, or the same place when it skips nothing. */
function afterNoise(sql: string, start: number, engine: SqlEngine): number {
  const skipped = matchAt(SPACE, sql, start) ?? matchAt(LINE_COMMENT[engine], sql, start);
  if (skipped !== null) return start + skipped.length;
  return sql.startsWith('/*', start) ? afterComment(sql, start, engine) : start;
}

function afterQuoted(sql: string, start: number, engine: SqlEngine): number {
  const character = sql[start];
  if (character === "'" || character === '"') return afterQuote(sql, start, engine === 'mysql');
  if (character === '`' && engine === 'mysql') return afterQuote(sql, start, false);
  const tag = engine === 'postgresql' ? matchAt(DOLLAR_TAG, sql, start) : null;
  return tag === null ? start : afterDollarQuote(sql, start, tag);
}

/** Words in small letters and single marks, without comments. Ends early at what it cannot judge. */
export function* readTokens(sql: string, engine: SqlEngine): Generator<SqlToken> {
  let index = 0;
  while (index < sql.length) {
    if (engine === 'mysql' && matchAt(EXECUTABLE_COMMENT, sql, index) !== null) return;
    const afterSkipped = afterNoise(sql, index, engine);
    if (afterSkipped > index) {
      index = afterSkipped;
      continue;
    }
    const quotedEnd = afterQuoted(sql, index, engine);
    if (quotedEnd > index) {
      yield { type: QUOTED, text: '' };
      index = quotedEnd;
      continue;
    }
    const word = matchAt(WORD, sql, index)?.toLowerCase();
    // Only in E'…' does PostgreSQL know escapes.
    if (word === 'e' && engine === 'postgresql' && sql[index + 1] === "'") {
      yield { type: QUOTED, text: '' };
      index = afterQuote(sql, index + 1, true);
      continue;
    }
    const text = word ?? sql.charAt(index);
    yield { type: word === undefined ? 'mark' : 'word', text };
    index += text.length;
  }
}
