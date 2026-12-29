import {
  parseExpressionAt,
  tokTypes,
  tokenizer,
  type Expression,
  type Literal,
  type Property,
  type SpreadElement,
} from 'acorn';
import { Binary, BSONRegExp, Decimal128, Double, Int32, Long, ObjectId, Timestamp, UUID } from 'mongodb';

const ECMA_VERSION = 2022;
const UNKNOWN_FLAG = /[^imsx]/;

const WHOLE_NUMBER = /^\d+$/;
const TIME_WITHOUT_ZONE = /^\s*\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*$/;
const ISO_DAY = /^\s*([+-]\d{6}|\d{4})-(\d{2})-(\d{2})(?!\d)/;
const DECIMAL_NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const SPECIAL_NUMBERS = new Set(['NaN', 'Infinity', '-Infinity']);
const MAX_INT = 2 ** 31;
const MAX_UINT = 2 ** 32 - 1;
const MAX_BYTE = 255;
const LONG_BITS = 64;
const HEX = /^(?:[0-9a-f]{2})*$/i;

type Argument = string | number | undefined;

function toLong(value: Argument): Long {
  return Long.fromString(String(value));
}

function toInt(value: Argument): Int32 {
  const number = typeof value === 'string' && !DECIMAL_NUMBER.test(value) ? Number.NaN : Number(value);
  // It would be cut to some other number without a word.
  if (!Number.isInteger(number) || number < -MAX_INT || number >= MAX_INT) {
    throw new Error(`${String(value)} does not fit into NumberInt`);
  }
  return new Int32(number);
}

function toDouble(value: Argument): Double {
  const text = String(value);
  if (!SPECIAL_NUMBERS.has(text) && (!DECIMAL_NUMBER.test(text) || !Number.isFinite(Number(text)))) {
    throw new Error(`${text} is not a number that Double can hold`);
  }
  return new Double(Number(text));
}

function toRegExp(pattern: Argument, flags: Argument = ''): BSONRegExp {
  if (typeof pattern !== 'string' || typeof flags !== 'string') {
    throw new Error('A pattern is written like BSONRegExp("^a", "i")');
  }
  return new BSONRegExp(pattern, flags);
}

function toDecimal(value: Argument): Decimal128 {
  return Decimal128.fromString(String(value));
}

function toDate(value: Argument): Date {
  const date = value === undefined ? new Date() : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${String(value)} is not a date`);
  return date;
}

/** JavaScript makes the 3rd of March out of the 31st of February. */
function hasImpossibleDay(text: string): boolean {
  const [, year, month, day] = ISO_DAY.exec(text) ?? [];
  if (year === undefined) return false;
  const date = new Date(`${year}-${String(month)}-01T00:00:00Z`);
  date.setUTCDate(Number(day));
  return date.getUTCDate() !== Number(day);
}

/** Unlike Date, it means the time in Greenwich when no time zone is given. */
function toIsoDate(value: Argument): Date {
  if (typeof value === 'string' && (!ISO_DAY.test(value) || hasImpossibleDay(value))) {
    throw new Error(`${value} is not a date`);
  }
  if (typeof value !== 'string' || !TIME_WITHOUT_ZONE.test(value)) return toDate(value);
  return toDate(`${value.trim().replace(' ', 'T')}Z`);
}

function isWholeUpTo(value: number, max: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= max;
}

function toTimestamp(seconds: Argument, increment: Argument): Timestamp {
  const [t, i] = [Number(seconds), Number(increment)];
  if (!isWholeUpTo(t, MAX_UINT) || !isWholeUpTo(i, MAX_UINT)) {
    throw new Error('A timestamp is written with two whole numbers, like Timestamp(1700000000, 1)');
  }
  return new Timestamp({ t, i });
}

/** It would become another number, without a word. */
function toLargeLong(value: bigint): Long {
  if (BigInt.asIntN(LONG_BITS, value) !== value)
    throw new Error(`${value} is too large. Try NumberDecimal("${value}")`);
  return Long.fromBigInt(value);
}

function toBytes(kind: Argument, hex: Argument): Binary {
  if (typeof kind !== 'number' || !isWholeUpTo(kind, MAX_BYTE) || typeof hex !== 'string' || !HEX.test(hex)) {
    throw new Error('Bytes are written like HexData(0, "00ff")');
  }
  return new Binary(Buffer.from(hex, 'hex'), kind);
}

/** The only calls that are understood. Each one just makes a value, and nothing is ever run. */
const CONSTRUCTORS: Readonly<Record<string, (first: Argument, second: Argument) => unknown>> = {
  ObjectId: (value) => new ObjectId(String(value)),
  UUID: (value) => new UUID(String(value)),
  ISODate: toIsoDate,
  Date: toDate,
  NumberLong: toLong,
  Long: toLong,
  NumberInt: toInt,
  Int32: toInt,
  NumberDouble: toDouble,
  Double: toDouble,
  NumberDecimal: toDecimal,
  Decimal128: toDecimal,
  HexData: toBytes,
  /** For patterns that cannot stand between slashes, because JavaScript does not know them. */
  BSONRegExp: toRegExp,
  Timestamp: toTimestamp,
};
const MAX_ARGUMENTS = 2;
export const EMPTY_PLACE = 'A list has an empty place';

function readKey({ key, computed }: Property): string {
  if (key.type === 'Identifier' && !computed) return key.name;
  if (key.type === 'Literal' && (typeof key.value === 'string' || typeof key.value === 'number'))
    return String(key.value);
  throw new Error('A field name is not valid');
}

/** The name of a field, and what stands behind it. */
export function splitProperty(property: Property | SpreadElement): [string, Expression] {
  if (property.type !== 'Property' || property.kind !== 'init' || property.shorthand || property.method) {
    throw new Error('Every field needs a value, like { status: "new" }');
  }
  return [readKey(property), property.value];
}

function readProperty(property: Property | SpreadElement): [string, unknown] {
  const [name, value] = splitProperty(property);
  return [name, readValue(value)];
}

function readArgument(input: Expression | SpreadElement): string | number {
  const value = readValue(input);
  if (typeof value === 'string' || typeof value === 'number') return value;
  throw new Error('Only a text or a number can stand between these round brackets');
}

function readCall(name: string, inputs: readonly (Expression | SpreadElement)[]): unknown {
  const construct = Object.hasOwn(CONSTRUCTORS, name) ? CONSTRUCTORS[name] : undefined;
  if (!construct || inputs.length > MAX_ARGUMENTS) throw new Error(`${name}(…) is not understood here`);
  const [first, second] = inputs.map(readArgument);
  return construct(first, second);
}

function readLiteral({ regex, value, raw = '' }: Literal): unknown {
  if (regex) {
    const [unknown] = UNKNOWN_FLAG.exec(regex.flags) ?? [];
    if (unknown) throw new Error(`MongoDB does not know the letter "${unknown}" after a pattern`);
    return new BSONRegExp(regex.pattern, regex.flags);
  }
  if (typeof value === 'bigint') return toLargeLong(value);
  // It would be rounded without a word, and another document found.
  if (typeof value === 'number' && WHOLE_NUMBER.test(raw) && !Number.isSafeInteger(value)) {
    throw new Error(`Such a large number needs quotes: NumberLong("${raw}")`);
  }
  return value;
}

export function readValue(node: Expression | SpreadElement): unknown {
  switch (node.type) {
    case 'Literal':
      return readLiteral(node);
    case 'ObjectExpression':
      return Object.fromEntries(node.properties.map(readProperty));
    case 'ArrayExpression':
      return node.elements.map((element) => {
        if (!element) throw new Error(EMPTY_PLACE);
        return readValue(element);
      });
    case 'UnaryExpression': {
      const value = readValue(node.argument);
      if (typeof value === 'number' && node.operator === '-') return -value;
      throw new Error(`"${node.operator}" is not understood here`);
    }
    case 'CallExpression':
    case 'NewExpression':
      if (node.callee.type === 'Identifier') return readCall(node.callee.name, node.arguments);
      throw new Error('This call is not understood here');
    case 'Identifier':
      throw new Error(`Text needs quotes: "${node.name}"`);
    default:
      throw new Error('Only values are understood here, not code');
  }
}

/** Only what the text consists of. Nothing of it is a value yet. */
export function parseExpression(text: string): Expression {
  const options = { ecmaVersion: ECMA_VERSION } as const;
  const node = parseExpressionAt(text, 0, options);
  // The parser stops after the first value. Whatever follows was meant to do something too.
  const [rest] = tokenizer(text.slice(node.end), options);
  if (rest && rest.type !== tokTypes.semi) throw new Error('There is something after the end');
  return node;
}

/**
 * Reads what people write in the MongoDB shell, such as { _id: ObjectId("…"), total: { $gt: 5 } }.
 * It is only parsed, never run, so a pasted text can do no harm.
 */
export function parseShellText(text: string): unknown {
  return readValue(parseExpression(text));
}
