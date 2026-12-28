import {
  parseExpressionAt,
  tokTypes,
  tokenizer,
  type Expression,
  type Literal,
  type Property,
  type SpreadElement,
} from 'acorn';
import { Binary, BSONRegExp, Decimal128, Int32, Long, ObjectId, Timestamp, UUID } from 'mongodb';

const ECMA_VERSION = 2022;
const REGEXP_FLAGS = /[^imsx]/g;

const WHOLE_NUMBER = /^\d+$/;
const TIME_WITHOUT_ZONE = /^\s*\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*$/;
const HEX = /^(?:[0-9a-f]{2})*$/i;

type Argument = string | number | undefined;

function toLong(value: Argument): Long {
  return Long.fromString(String(value));
}

function toInt(value: Argument): Int32 {
  return new Int32(Number(value));
}

function toDecimal(value: Argument): Decimal128 {
  return Decimal128.fromString(String(value));
}

function toDate(value: Argument): Date {
  const date = value === undefined ? new Date() : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`${String(value)} is not a date`);
  return date;
}

/** Unlike Date, it means the time in Greenwich when no time zone is given. */
function toIsoDate(value: Argument): Date {
  if (typeof value !== 'string' || !TIME_WITHOUT_ZONE.test(value)) return toDate(value);
  return toDate(`${value.trim().replace(' ', 'T')}Z`);
}

function toBytes(kind: Argument, hex: Argument): Binary {
  if (typeof kind !== 'number' || typeof hex !== 'string' || !HEX.test(hex)) {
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
  NumberDecimal: toDecimal,
  Decimal128: toDecimal,
  HexData: toBytes,
  Timestamp: (seconds, increment) => new Timestamp({ t: Number(seconds), i: Number(increment) }),
};
const MAX_ARGUMENTS = 2;

function readKey({ key, computed }: Property): string {
  if (key.type === 'Identifier' && !computed) return key.name;
  if (key.type === 'Literal' && (typeof key.value === 'string' || typeof key.value === 'number'))
    return String(key.value);
  throw new Error('A field name is not valid');
}

function readProperty(property: Property | SpreadElement): [string, unknown] {
  if (property.type !== 'Property' || property.kind !== 'init' || property.shorthand || property.method) {
    throw new Error('Every field needs a value, like { status: "new" }');
  }
  return [readKey(property), readValue(property.value)];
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
  if (regex) return new BSONRegExp(regex.pattern, regex.flags.replace(REGEXP_FLAGS, ''));
  if (typeof value === 'bigint') return Long.fromBigInt(value);
  // It would be rounded without a word, and another document found.
  if (typeof value === 'number' && WHOLE_NUMBER.test(raw) && !Number.isSafeInteger(value)) {
    throw new Error(`Such a large number needs quotes: NumberLong("${raw}")`);
  }
  return value;
}

function readValue(node: Expression | SpreadElement): unknown {
  switch (node.type) {
    case 'Literal':
      return readLiteral(node);
    case 'ObjectExpression':
      return Object.fromEntries(node.properties.map(readProperty));
    case 'ArrayExpression':
      return node.elements.map((element) => {
        if (!element) throw new Error('A list has an empty place');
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

/**
 * Reads what people write in the MongoDB shell, such as { _id: ObjectId("…"), total: { $gt: 5 } }.
 * It is only parsed, never run, so a pasted text can do no harm.
 */
export function parseShellText(text: string): unknown {
  const options = { ecmaVersion: ECMA_VERSION } as const;
  const node = parseExpressionAt(text, 0, options);
  // The parser stops after the first value. Whatever follows was meant to do something too.
  const [rest] = tokenizer(text.slice(node.end), options);
  if (rest && rest.type !== tokTypes.semi) throw new Error('There is something after the end');
  return readValue(node);
}
