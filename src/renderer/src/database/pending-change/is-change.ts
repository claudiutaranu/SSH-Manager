import type { SqlEngine } from '@shared/database.js';
import { readTokens, type SqlToken } from './sql-tokens.js';

const CHANGES: Record<SqlEngine, ReadonlySet<string>> = {
  mysql: new Set(['insert', 'update', 'delete', 'replace']),
  postgresql: new Set(['insert', 'update', 'delete']),
};
const READS = new Set(['select', 'values', 'table']);
/** What comes after them in a WITH is a name, even when it looks like a command. */
const BEFORE_A_NAME = new Set(['with', 'recursive', ',']);

/** WITH names some queries first, each in brackets. The command that uses them comes after that. */
function findMainVerb(tokens: Iterable<SqlToken>, changes: ReadonlySet<string>): string | null {
  let depth = 0;
  let previous = 'with';
  for (const { type, text } of tokens) {
    if (type === 'mark' && text === ';') return null;
    if (type === 'mark' && text === '(') depth += 1;
    if (type === 'mark' && text === ')') depth -= 1;
    // The bracket around the whole text was closed.
    if (depth < 0) return null;
    const isCommand = type === 'word' && (changes.has(text) || READS.has(text));
    if (depth === 0 && isCommand && !BEFORE_A_NAME.has(previous)) return text;
    previous = text;
  }
  return null;
}

/**
 * Only decides where a text is sent: the main process checks it again. When in doubt it is not a
 * change, because the way for queries refuses every change.
 */
export function isChange(sql: string, engine: SqlEngine): boolean {
  const changes = CHANGES[engine];
  const tokens = readTokens(sql, engine);
  for (let next = tokens.next(); next.done !== true; next = tokens.next()) {
    const { type, text } = next.value;
    if (type === 'mark' && text === '(') continue;
    if (type !== 'word') return false;
    if (text !== 'with') return changes.has(text);
    const verb = findMainVerb(tokens, changes);
    return verb !== null && changes.has(verb);
  }
  return false;
}
