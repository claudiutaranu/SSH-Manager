import { isDeepStrictEqual } from 'node:util';

import type { DatabaseCell } from '@shared/database.js';
import { toExactNumber } from './exact-number.js';
import type { MysqlKind } from './mysql-column-kind.js';

/** A FLOAT is shown with six digits. */
const FLOAT_TOLERANCE = 1e-5;
const TEMPORAL = /^(-?)(\d+(?:[-/:T ]\d+)*)(?:\.(\d*))?$/;
const JSON_TEXT_OR_NUMBER = /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;

function isSameNumber(typed: string, stored: string): boolean {
  const exact = toExactNumber(typed);
  return exact !== null && exact === toExactNumber(stored);
}

function isCloseNumber(typed: string, stored: string, tolerance: number): boolean {
  if (toExactNumber(typed) === null) return false;
  const [left, right] = [Number(typed), Number(stored)];
  return left === right || Math.abs(left - right) <= Math.abs(right) * tolerance;
}

function readMoment(text: string): { sign: string; parts: number[]; fraction: string } | null {
  const [, sign = '', parts, fraction = ''] = TEMPORAL.exec(text.trim()) ?? [];
  return parts === undefined
    ? null
    : { sign, parts: parts.split(/[-/:T ]/).map(Number), fraction: fraction.replace(/0+$/, '') };
}

/** "2026-1-5" is stored as "2026-01-05". What was left out has to be zero. */
function isSameMoment(typed: string, stored: string): boolean {
  const [left, right] = [readMoment(typed), readMoment(stored)];
  if (!left || !right || left.sign !== right.sign || left.fraction !== right.fraction) return false;
  const length = Math.max(left.parts.length, right.parts.length);
  return Array.from({ length }, (_, index) => index).every(
    (index) => (left.parts[index] ?? 0) === (right.parts[index] ?? 0),
  );
}

/** With its numbers as exact texts, because reading them as numbers would round them. */
function readJson(text: string): unknown {
  const exact = text.replaceAll(JSON_TEXT_OR_NUMBER, (part) =>
    // Marked, so a number never equals a text with the same digits.
    part.startsWith('"') ? `"t${part.slice(1)}` : `"n${toExactNumber(part) ?? part}"`,
  );
  return JSON.parse(exact);
}

function isSameJson(typed: string, stored: string): boolean {
  try {
    return isDeepStrictEqual(readJson(typed), readJson(stored));
  } catch {
    return false;
  }
}

function isSameSet(typed: string, stored: string): boolean {
  const sorted = (text: string): string[] => [...new Set(text.split(','))].sort();
  return isDeepStrictEqual(sorted(typed), sorted(stored));
}

/**
 * Even a strict server rounds a DECIMAL, cuts spaces, and takes "2" for the second value of an ENUM,
 * all without an error. So what it stored is compared with what was typed.
 */
export function isStoredAsTyped(kind: MysqlKind, typed: DatabaseCell, stored: DatabaseCell): boolean {
  if (typed === null || stored === null || typed === stored) return typed === stored;
  switch (kind) {
    case 'integer':
    case 'decimal':
      return isSameNumber(typed, stored);
    case 'double':
      return isCloseNumber(typed, stored, 0);
    case 'float':
      return isCloseNumber(typed, stored, FLOAT_TOLERANCE);
    case 'date':
    case 'time':
    case 'datetime':
    case 'timestamp':
      return isSameMoment(typed, stored);
    case 'json':
      return isSameJson(typed, stored);
    case 'set':
      return isSameSet(typed, stored);
    default:
      return false;
  }
}
