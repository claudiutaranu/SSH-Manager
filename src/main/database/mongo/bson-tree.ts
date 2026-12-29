import { BSON } from 'mongodb';

import { AppError } from '../../app-error.js';

/**
 * A stored value with its exact bytes. Objects of this language would lose some of it: whether 1 is
 * an Int32 or a Double, and the order of fields that are called like numbers.
 */
export type StoredValue = { type: number; bytes: Buffer } & (
  | { kind: 'document'; fields: readonly StoredField[] }
  | { kind: 'list'; items: readonly StoredValue[] }
  | { kind: 'value'; value: unknown }
);
export type StoredField = { name: string; value: StoredValue };
export type StoredDocument = Extract<StoredValue, { kind: 'document' }>;
type StoredList = Extract<StoredValue, { kind: 'list' }>;
type Place = { bytes: Buffer; offset: number };

export const BSON_TYPE = { double: 1, document: 3, list: 4, regExp: 11, int: 16, long: 18, decimal: 19 } as const;
const LENGTH_SIZE = 4;
const OBJECT_ID_SIZE = 12;
/** By the number that stands before the name of a field in BSON. */
const FIXED_SIZES: ReadonlyMap<number, number> = new Map([
  [BSON_TYPE.double, 8],
  [6, 0],
  [7, OBJECT_ID_SIZE],
  [8, 1],
  [9, 8],
  [10, 0],
  [BSON_TYPE.int, 4],
  [17, 8],
  [BSON_TYPE.long, 8],
  [BSON_TYPE.decimal, 16],
  [127, 0],
  [255, 0],
]);
/** What comes in addition to the length that stands at the start of a value. */
const EXTRA_SIZES: ReadonlyMap<number, number> = new Map([
  [2, LENGTH_SIZE],
  [BSON_TYPE.document, 0],
  [BSON_TYPE.list, 0],
  [5, LENGTH_SIZE + 1],
  [12, LENGTH_SIZE + OBJECT_ID_SIZE],
  [13, LENGTH_SIZE],
  [14, LENGTH_SIZE],
  [15, 0],
]);
/** As $type calls them in an expression. */
const TYPE_NAMES: ReadonlyMap<number, string> = new Map([
  [BSON_TYPE.double, 'double'],
  [2, 'string'],
  [BSON_TYPE.document, 'object'],
  [BSON_TYPE.list, 'array'],
  [5, 'binData'],
  [6, 'undefined'],
  [7, 'objectId'],
  [8, 'bool'],
  [9, 'date'],
  [10, 'null'],
  [BSON_TYPE.regExp, 'regex'],
  [12, 'dbPointer'],
  [13, 'javascript'],
  [14, 'symbol'],
  [15, 'javascriptWithScope'],
  [BSON_TYPE.int, 'int'],
  [17, 'timestamp'],
  [BSON_TYPE.long, 'long'],
  [BSON_TYPE.decimal, 'decimal'],
  [127, 'maxKey'],
  [255, 'minKey'],
]);

function unknownType(type: number): AppError {
  return new AppError('DATABASE_CHANGE_REFUSED', `This document holds a kind of value that is not known here: ${type}`);
}

export function typeNameOf({ type }: StoredValue): string {
  const name = TYPE_NAMES.get(type);
  if (name === undefined) throw unknownType(type);
  return name;
}

function sizeOf(type: number, { bytes, offset }: Place): number {
  const fixed = FIXED_SIZES.get(type);
  if (fixed !== undefined) return fixed;
  // Two texts, each of which ends with a zero.
  if (type === BSON_TYPE.regExp) return bytes.indexOf(0, bytes.indexOf(0, offset) + 1) + 1 - offset;
  const extra = EXTRA_SIZES.get(type);
  if (extra === undefined) throw unknownType(type);
  return bytes.readInt32LE(offset) + extra;
}

function readLeaf(type: number, bytes: Buffer): unknown {
  const { v } = BSON.deserialize(joinFields([{ name: 'v', value: { kind: 'value', type, bytes, value: null } }]), {
    promoteValues: false,
    promoteLongs: false,
    promoteBuffers: false,
    bsonRegExp: true,
    validation: { utf8: false },
  });
  return v;
}

function readFields(bytes: Buffer): StoredField[] {
  const fields: StoredField[] = [];
  let offset = LENGTH_SIZE;
  while (offset < bytes.length - 1) {
    const type = bytes.readUInt8(offset);
    const nameEnd = bytes.indexOf(0, offset + 1);
    const name = bytes.toString('utf8', offset + 1, nameEnd);
    const end = nameEnd + 1 + sizeOf(type, { bytes, offset: nameEnd + 1 });
    fields.push({ name, value: readStored(type, bytes.subarray(nameEnd + 1, end)) });
    offset = end;
  }
  return fields;
}

function readStored(type: number, bytes: Buffer): StoredValue {
  if (type === BSON_TYPE.document) return { kind: 'document', type, bytes, fields: readFields(bytes) };
  if (type === BSON_TYPE.list) return { kind: 'list', type, bytes, items: readFields(bytes).map(({ value }) => value) };
  return { kind: 'value', type, bytes, value: readLeaf(type, bytes) };
}

export function readStoredDocument(bytes: Buffer): StoredDocument {
  return { kind: 'document', type: BSON_TYPE.document, bytes, fields: readFields(bytes) };
}

function joinFields(fields: readonly StoredField[]): Buffer {
  const parts = fields.flatMap(({ name, value }) => [Buffer.from([value.type]), Buffer.from(`${name}\0`), value.bytes]);
  const content = Buffer.concat(parts);
  const size = Buffer.alloc(LENGTH_SIZE);
  size.writeInt32LE(LENGTH_SIZE + content.length + 1);
  return Buffer.concat([size, content, Buffer.alloc(1)]);
}

export function joinDocument(fields: readonly StoredField[]): StoredDocument {
  return { kind: 'document', type: BSON_TYPE.document, bytes: joinFields(fields), fields };
}

export function joinList(items: readonly StoredValue[]): StoredList {
  const bytes = joinFields(items.map((value, index) => ({ name: String(index), value })));
  return { kind: 'list', type: BSON_TYPE.list, bytes, items };
}

/** Maps keep the order of all fields. Objects would put those that are called like numbers first. */
export function toSendableFields({ fields }: StoredDocument): Map<string, unknown> {
  return new Map(fields.map(({ name, value }) => [name, toSendable(value)]));
}

/** What the driver turns into the same bytes again. */
export function toSendable(stored: StoredValue): unknown {
  if (stored.kind === 'document') return toSendableFields(stored);
  return stored.kind === 'list' ? stored.items.map(toSendable) : stored.value;
}

/** None for undefined, which the driver leaves out. */
function encode(value: unknown): StoredValue | undefined {
  return readFields(Buffer.from(BSON.serialize(new Map([['v', value]]))))[0]?.value;
}

/** The type and the bytes that a value gets when it is sent. */
export function toStored(value: unknown): StoredValue {
  const stored = encode(value);
  if (stored) return stored;
  throw new AppError('DATABASE_CHANGE_REFUSED', 'This value cannot be stored');
}

export function isSame(left: StoredValue, right: StoredValue): boolean {
  return left.type === right.type && left.bytes.equals(right.bytes);
}

/** False for the few old kinds of values that the driver would change on the way back to the server. */
export function canBeSent(stored: StoredValue): boolean {
  const sent = encode(toSendable(stored));
  return sent !== undefined && isSame(sent, stored);
}
