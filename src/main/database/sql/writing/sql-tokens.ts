import type { SqlEngine } from '@shared/database.js';
import { AppError } from '../../../app-error.js';

/** How this server, with its present settings, reads quotes. */
export type Quoting = {
  engine: SqlEngine;
  /** A backslash inside a text takes the next letter with it. */
  hasBackslashEscapes: boolean;
  /** "x" is a name and not a text. Always so in PostgreSQL. */
  hasAnsiQuotes: boolean;
};
/** A word is a command, a name or a number. A name is one in quotes, and never a command. */
export type Token = { type: 'word' | 'name' | 'text' | 'sign'; text: string; start: number; end: number };

/** Letters that are no plain ones, such as a hard space, belong to names for every server. */
const WORD = /[\w$\u0080-\uffff]+/y;
const SPACES = /[ \t\n\r\f\v]+/y;
const DOLLAR_QUOTE = /\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/y;
/** For MySQL two dashes alone are only two minus signs. */
const MYSQL_LINE_COMMENT = /--(?=[\u0000-\u0020\u007f]|$)|#/y;
const POSTGRES_LINE_COMMENT = /--/y;

export function refuse(reason: string): never {
  throw new AppError('DATABASE_CHANGE_REFUSED', reason);
}

function matchAt(pattern: RegExp, sql: string, index: number): string | null {
  pattern.lastIndex = index;
  return pattern.exec(sql)?.[0] ?? null;
}

/** Answers with the place after the closing quote. A doubled quote is a part of the text. */
function endOfQuoted(sql: string, start: number, hasEscapes: boolean): number {
  const quote = sql[start];
  let index = start + 1;
  while (index < sql.length) {
    if (hasEscapes && sql[index] === '\\') index += 2;
    else if (sql[index] !== quote) index += 1;
    else if (sql[index + 1] === quote) index += 2;
    else return index + 1;
  }
  return refuse('A quote is opened and never closed.');
}

/** Servers disagree on where some comments end, and run what is inside of others. */
function endOfComment(sql: string, start: number): number {
  const close = sql.indexOf('*/', start + 2);
  if (close < 0) return refuse('A comment is opened and never closed.');
  const body = sql.slice(start + 2, close);
  if (/^M?!/i.test(body)) return refuse('Comments that the server runs, such as /*! … */, are not allowed here.');
  if (body.includes('/*')) return refuse('A comment inside of another comment is not allowed here.');
  if (body.startsWith('+') && /set_var/i.test(body)) return refuse('SET_VAR is not allowed here.');
  return close + 2;
}

function endOfLine(sql: string, start: number): number {
  const end = sql.indexOf('\n', start);
  const line = sql.slice(start, end < 0 ? sql.length : end);
  if (/\r(?!$)/.test(line) || (end < 0 && line.endsWith('\r'))) {
    return refuse('A comment contains a line end that servers read differently.');
  }
  return end < 0 ? sql.length : end + 1;
}

class Reader {
  private readonly tokens: Token[] = [];
  private index = 0;

  constructor(
    private readonly sql: string,
    private readonly quoting: Quoting,
  ) {}

  readAll(): Token[] {
    const { sql } = this;
    if (sql.includes('\0')) refuse('The text contains a character that is not allowed.');
    while (this.index < sql.length) this.readNext();
    return this.tokens;
  }

  private get isPostgres(): boolean {
    return this.quoting.engine === 'postgresql';
  }

  private readNext(): void {
    const { sql, index } = this;
    const spaces = matchAt(SPACES, sql, index);
    if (spaces !== null) this.index += spaces.length;
    else if (sql.startsWith('/*', index)) this.index = endOfComment(sql, index);
    else if (matchAt(this.isPostgres ? POSTGRES_LINE_COMMENT : MYSQL_LINE_COMMENT, sql, index) !== null) {
      this.index = endOfLine(sql, index);
    } else if (sql[index] === "'") this.readText();
    else if (sql[index] === '"') this.readDoubleQuoted();
    else if (sql[index] === '`' && !this.isPostgres) this.add('name', endOfQuoted(sql, index, false));
    else if (this.isPostgres && sql[index] === '$') this.readDollar();
    else this.readWordOrSign();
  }

  private readText(): void {
    const { sql, index } = this;
    const before = this.tokens.at(-1);
    const prefix = before?.type === 'word' && before.end === index ? before.text : '';
    if (!this.isPostgres) {
      this.add('text', endOfQuoted(sql, index, this.quoting.hasBackslashEscapes));
      return;
    }
    if (/^\d/.test(prefix)) refuse('Put a space between the number and the quote.');
    // PostgreSQL goes on with the rules of the first part, wherever the second one begins.
    if (before?.type === 'text') refuse('Two texts next to each other are not allowed here. Write them as one.');
    const hasEscapes = /^e$/i.test(prefix);
    const end = endOfQuoted(sql, index, hasEscapes);
    if (this.quoting.hasBackslashEscapes && !hasEscapes && sql.slice(index, end).includes('\\')) {
      refuse("This server reads a backslash in its own way. Write the text as E'…'.");
    }
    this.add('text', end);
  }

  private readDoubleQuoted(): void {
    const { hasAnsiQuotes, hasBackslashEscapes } = this.quoting;
    const isName = this.isPostgres || hasAnsiQuotes;
    this.add(isName ? 'name' : 'text', endOfQuoted(this.sql, this.index, !isName && hasBackslashEscapes));
  }

  /** Anything can be between two of the same marks, such as $a$ … $a$. */
  private readDollar(): void {
    const { sql, index } = this;
    const mark = matchAt(DOLLAR_QUOTE, sql, index);
    if (mark === null) {
      if (/\d/.test(sql[index + 1] ?? '')) refuse('Write the value itself instead of $1.');
      this.add('sign', index + 1);
      return;
    }
    const close = sql.indexOf(mark, index + mark.length);
    if (close < 0) refuse('A quote is opened and never closed.');
    this.add('text', close + mark.length);
  }

  private readWordOrSign(): void {
    const word = matchAt(WORD, this.sql, this.index);
    if (word === null) {
      this.add('sign', this.index + 1);
      return;
    }
    // Newer and older servers disagree on whether a quote begins here.
    if (this.isPostgres ? /^\d.*\$/.test(word) : /\$.*\$/.test(word)) {
      refuse(`Put quotes around the name ${word}, or leave out the $.`);
    }
    this.add('word', this.index + word.length);
  }

  private add(type: Token['type'], end: number): void {
    this.tokens.push({ type, text: this.sql.slice(this.index, end), start: this.index, end });
    this.index = end;
  }
}

/** Takes a text apart in the same way as the server, and refuses it when that is not certain. */
export function readTokens(sql: string, quoting: Quoting): Token[] {
  return new Reader(sql, quoting).readAll();
}
