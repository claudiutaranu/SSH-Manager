import { AppError } from '../../app-error.js';

/** Spaces, comments and opening brackets that may stand before the first word. */
const LEADING_NOISE = /^(?:\s+|\(|#[^\n]*(?:\n|$)|--(?:\s[^\n]*)?(?:\n|$)|\/\*[\s\S]*?\*\/)+/;
const READING_COMMAND = /^(?:select|show|describe|desc|explain|with|table|values)\b/i;
/** The server runs what is inside, although it looks like a comment. */
const EXECUTABLE_COMMENT = /\/\*M?!/i;
/**
 * Servers disagree on where these comments end: PostgreSQL counts the ones inside, and takes a lone
 * carriage return for the end of a line. What one of them skips, another one would run.
 */
const AMBIGUOUS_COMMENT = /\r(?!\n)|\/\*(?:(?!\*\/)[\s\S])*?\/\*/;
const WRITES_A_FILE = /\binto\b[\s\S]*\b(?:outfile|dumpfile)\b/i;

/** Spaces or comments. Limited, so an endless row of comments cannot keep the app busy. */
const GAP = String.raw`(?:\s|/\*[\s\S]{0,1000}?\*/|--[^\n]{0,1000}\n|#[^\n]{0,1000}\n)+`;
/** Allowed by MySQL in a transaction that only reads, but it keeps everyone else from changing the rows. */
const LOCKS_ROWS = new RegExp(String.raw`\b(?:for${GAP}share|lock${GAP}in${GAP}share${GAP}mode)\b`, 'i');

/**
 * The first of two barriers. A read-only transaction, the second one, stops every change to the
 * rows, but MySQL and MariaDB still allow DROP, TRUNCATE, GRANT or SET inside it, and PostgreSQL
 * COPY to a program. So only commands that read get this far. When in doubt it refuses: a text that only mentions these words does no harm.
 */
export function assertReadOnly(sql: string): void {
  const [noise = ''] = LEADING_NOISE.exec(sql) ?? [];
  const command = sql.slice(noise.length);
  const isReading = READING_COMMAND.test(command) && !AMBIGUOUS_COMMENT.test(noise);
  if (!isReading || [EXECUTABLE_COMMENT, WRITES_A_FILE, LOCKS_ROWS].some((forbidden) => forbidden.test(sql))) {
    throw new AppError('DATABASE_READ_ONLY', 'Only commands that read are allowed');
  }
}
