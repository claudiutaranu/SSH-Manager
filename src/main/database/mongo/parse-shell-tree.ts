import type { Expression, SpreadElement } from 'acorn';

import { EMPTY_PLACE, parseExpression, readValue, splitProperty } from './parse-shell-text.js';

/** A number as it was typed, without a type such as NumberLong. */
export type PlainNumber = { value: number; text: string };
/** What was typed, in its order. A value is read only when it is needed, because an unchanged one never is. */
export type TypedValue =
  | { kind: 'document'; fields: readonly TypedField[] }
  | { kind: 'list'; items: readonly TypedValue[] }
  | { kind: 'value'; text: string; readNumber: () => PlainNumber | null; read: () => unknown };
export type TypedField = { name: string; value: TypedValue };
export type TypedDocument = Extract<TypedValue, { kind: 'document' }>;

const DECIMAL_NOTATION = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

function readNumber(node: Expression | SpreadElement): PlainNumber | null {
  const isNegative = node.type === 'UnaryExpression' && node.operator === '-';
  const literal = isNegative ? node.argument : node;
  if (literal.type !== 'Literal' || typeof literal.value !== 'number') return null;
  const value = readValue(node);
  if (typeof value !== 'number') return null;
  const raw = literal.raw ?? '';
  const isDecimal = DECIMAL_NOTATION.test(raw);
  if (!Number.isFinite(value) || (!isDecimal && !Number.isSafeInteger(value))) {
    throw new Error(`${raw} is too large to be kept exactly`);
  }
  return { value, text: isDecimal ? `${isNegative ? '-' : ''}${raw}` : String(value) };
}

function toFields(entries: readonly (readonly [string, Expression])[], text: string): TypedField[] {
  const names = new Set<string>();
  return entries.map(([name, value]) => {
    if (names.has(name)) throw new Error(`The field "${name}" is there twice`);
    if (name.includes('\0')) throw new Error('The name of a field cannot hold a zero');
    names.add(name);
    return { name, value: toTyped(value, text) };
  });
}

function toTyped(node: Expression | SpreadElement, text: string): TypedValue {
  if (node.type === 'ObjectExpression') {
    return { kind: 'document', fields: toFields(node.properties.map(splitProperty), text) };
  }
  if (node.type === 'ArrayExpression') {
    const items = node.elements.map((element) => {
      if (!element) throw new Error(EMPTY_PLACE);
      return toTyped(element, text);
    });
    return { kind: 'list', items };
  }
  return {
    kind: 'value',
    text: text.slice(node.start, node.end),
    readNumber: () => readNumber(node),
    read: () => readValue(node),
  };
}

/** The same language as in a filter. It keeps the order of all fields, and refuses a field that is there twice. */
export function parseShellTree(text: string): TypedValue {
  return toTyped(parseExpression(text), text);
}
