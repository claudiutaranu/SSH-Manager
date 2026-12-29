import { readTokens, refuse, type Quoting, type Token } from './sql-tokens.js';

/** One command whose effect a ROLLBACK takes back. The text is without anything after it. */
export type InspectedChange = {
  sql: string;
  changesEveryRow: boolean;
  /** MySQL counts a row that takes the place of another one as two. */
  countsTwice: boolean;
};

const ONLY_ONE = 'Only one INSERT, UPDATE, DELETE or REPLACE can be run here, because only those can be undone.';
const CHANGING = new Set(['INSERT', 'UPDATE', 'DELETE']);
const MAIN_COMMANDS = new Set([...CHANGING, 'REPLACE', 'SELECT', 'MERGE', 'TABLE', 'VALUES', 'SEARCH', 'CYCLE']);
/** After these a word is a name, even when it is written like a command. */
const NAME_FOLLOWS = new Set(['.', ',', '@', ':', 'AS', 'WITH', 'RECURSIVE']);

/** Upper case for words, and nothing for what stands in quotes. */
function commandOf(token: Token | undefined): string {
  return token?.type === 'word' || token?.type === 'sign' ? token.text.toUpperCase() : '';
}

/** A trailing semicolon is fine, a second command is not. */
function withoutEnd(tokens: readonly Token[]): Token[] {
  const end = tokens.findIndex((token) => token.type === 'sign' && token.text === ';');
  if (end < 0) return [...tokens];
  if (tokens.slice(end).some((token) => commandOf(token) !== ';')) {
    refuse(`${ONLY_ONE} There is a second command after the semicolon.`);
  }
  return tokens.slice(0, end);
}

type PlacedToken = { token: Token; command: string; before: string; depth: number };

function place(tokens: readonly Token[]): PlacedToken[] {
  let depth = 0;
  const placed = tokens.map((token, index) => {
    const command = commandOf(token);
    if (command === ')') depth -= 1;
    if (depth < 0) refuse('A bracket is closed that was never opened.');
    const item = { token, command, before: commandOf(tokens[index - 1]), depth };
    if (command === '(') depth += 1;
    return item;
  });
  if (depth !== 0) refuse('A bracket is opened and never closed.');
  return placed;
}

function findMain(placed: readonly PlacedToken[]): number {
  if (placed[0]?.command !== 'WITH') return 0;
  return placed.findIndex(
    ({ command, before, depth }, index) =>
      index > 0 && depth === 0 && MAIN_COMMANDS.has(command) && !NAME_FOLLOWS.has(before),
  );
}

function assertNothingHidden(placed: readonly PlacedToken[], main: number, { engine }: Quoting): void {
  const isInserting = ['INSERT', 'REPLACE'].includes(placed[main]?.command ?? '');
  const intos = placed.filter(({ command, before }) => command === 'INTO' && !NAME_FOLLOWS.has(before));
  if (intos.length > (isInserting ? 1 : 0) || placed.some(({ command }) => /^(?:OUT|DUMP)FILE$/.test(command))) {
    refuse('Writing a result somewhere with INTO cannot be undone.');
  }
  if (engine !== 'postgresql') return;
  // PostgreSQL can change more tables in the queries of a WITH, and would count only the last one.
  const hidden = placed.find(
    ({ command, before, depth }) =>
      depth > 0 && (CHANGING.has(command) || command === 'MERGE') && (before === '(' || before === ')'),
  );
  if (hidden) {
    refuse(`${ONLY_ONE} There is another ${hidden.command} in brackets. If it is a name, put it in double quotes.`);
  }
}

/**
 * Lets through one INSERT, UPDATE, DELETE or REPLACE. When in doubt it refuses. PostgreSQL functions
 * inside of it are allowed, although a few of them, such as setval or lo_export, do more than a
 * ROLLBACK takes back.
 */
export function inspectChange(sql: string, quoting: Quoting): InspectedChange {
  const placed = place(withoutEnd(readTokens(sql, quoting)));
  const main = findMain(placed);
  const command = placed[main]?.command ?? '';
  if (!CHANGING.has(command) && !(command === 'REPLACE' && quoting.engine === 'mysql')) refuse(ONLY_ONE);
  if (command === 'DELETE' && placed[main + 1]?.command === 'HISTORY') refuse('Deleting the history cannot be undone.');
  assertNothingHidden(placed, main, quoting);
  const hasCondition = placed.some(
    (item, index) => index > main && item.depth === 0 && item.command === 'WHERE' && !NAME_FOLLOWS.has(item.before),
  );
  const start = placed[0]?.token.start ?? 0;
  return {
    sql: sql.slice(start, placed.at(-1)?.token.end ?? start),
    countsTwice:
      quoting.engine === 'mysql' &&
      (command === 'REPLACE' || placed.some((item) => item.command === 'DUPLICATE' && item.before === 'ON')),
    changesEveryRow: (command === 'UPDATE' || command === 'DELETE') && !hasCondition,
  };
}
