import type { Document } from 'mongodb';

import type { DocumentQuery } from '@shared/database.js';
import { AppError } from '../../app-error.js';
import { parseShellText } from './parse-shell-text.js';

export type ReadyQuery =
  { type: 'find'; filter: Document; sort: Record<string, 1 | -1> | null } | { type: 'aggregate'; pipeline: Document[] };

const SHOWN_LENGTH = 30;
/** The only stages that write. Everything else that a pipeline can do is reading. */
const WRITING_STAGES = new Set(['$out', '$merge']);

function isDocument(value: unknown): value is Document {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

/** The parser names only a position. What stands there says more. */
export function explain(error: unknown, text: string): string {
  if (error instanceof SyntaxError && 'pos' in error && typeof error.pos === 'number') {
    const place = text.slice(error.pos, error.pos + SHOWN_LENGTH).trim();
    return place === '' ? 'Something is missing at the end' : `Something is wrong near: ${place}`;
  }
  return error instanceof Error ? error.message : 'It cannot be read';
}

function read(text: string, what: string): unknown {
  try {
    return parseShellText(text);
  } catch (error) {
    const reason = explain(error, text);
    throw new AppError('DATABASE_FAILED', `The ${what} is not valid. ${reason}`, { cause: error });
  }
}

function readDocument(text: string, what: string): Document {
  if (text.trim() === '') return {};
  const value = read(text, what);
  if (isDocument(value)) return value;
  throw new AppError('DATABASE_FAILED', `The ${what} must be written between braces, like { status: "new" }`);
}

function readSort(text: string): Record<string, 1 | -1> | null {
  const entries = Object.entries<unknown>(readDocument(text, 'sort')).map(([field, direction]): [string, 1 | -1] => {
    if (direction === 1 || direction === -1) return [field, direction];
    throw new AppError('DATABASE_FAILED', `Sort by "${field}" with 1 (ascending) or -1 (descending)`);
  });
  return entries.length === 0 ? null : Object.fromEntries(entries);
}

function writes(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(writes);
  if (!isDocument(value)) return false;
  return Object.entries<unknown>(value).some(([key, inner]) => WRITING_STAGES.has(key) || writes(inner));
}

/** Checks exactly the pipeline that is sent, so there is no second opinion on what a text means. */
function readPipeline(text: string): Document[] {
  const value = read(text, 'pipeline');
  const stages: unknown[] = Array.isArray(value) ? value : [value];
  if (writes(stages)) throw new AppError('DATABASE_READ_ONLY', '$out and $merge write, so they are refused');
  if (stages.every(isDocument)) return stages;
  throw new AppError('DATABASE_FAILED', 'Every stage must be written between braces, like { $match: {} }');
}

export function readQuery(query: DocumentQuery): ReadyQuery {
  if (query.type === 'aggregate') return { type: 'aggregate', pipeline: readPipeline(query.pipeline) };
  return { type: 'find', filter: readDocument(query.filter, 'filter'), sort: readSort(query.sort) };
}
