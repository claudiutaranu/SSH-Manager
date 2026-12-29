import { Binary, BSON, BSONRegExp, BSONSymbol, Code, Decimal128, Double, Int32, Long, MaxKey, MinKey } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  canBeSent,
  readStoredDocument,
  toSendableFields,
  toStored,
  type StoredDocument,
} from '@main/database/mongo/bson-tree.js';
import { planDelete, planInsert, planUpdate } from '@main/database/mongo/document-change.js';
import { writeEditText } from '@main/database/mongo/edit-text.js';

type Fields = readonly (readonly [string, unknown])[];

const int = (value: number): Int32 => new Int32(value);
const double = (value: number): Double => new Double(value);
const store = (fields: Fields): StoredDocument =>
  readStoredDocument(toStored(new Map([['_id', int(1)], ...fields])).bytes);
/** A field of a type that the driver cannot write any more. */
const storeRaw = (type: number, bytes: Buffer): StoredDocument => {
  const start = toStored(new Map<string, unknown>([['_id', int(1)]])).bytes.subarray(4, -1);
  const content = Buffer.concat([start, Buffer.from([type]), Buffer.from('old\0'), bytes]);
  const end = Buffer.concat([Buffer.from([16]), Buffer.from('n\0'), Buffer.from([5, 0, 0, 0, 0])]);
  const size = Buffer.alloc(4);
  size.writeInt32LE(size.length + content.length + end.length);
  return readStoredDocument(Buffer.concat([size, content, end]));
};
/** What is sent for a text that was edited, with every type written out. */
const change = (stored: StoredDocument, edit: (text: string) => string): unknown => {
  const plan = planUpdate(stored, edit(writeEditText(stored)));
  return (
    plan &&
    JSON.parse(
      BSON.EJSON.stringify(BSON.deserialize(BSON.serialize(plan.update), { promoteValues: false }), { relaxed: false }),
    )
  );
};
const setTo = (value: unknown): unknown => JSON.parse(BSON.EJSON.stringify({ $set: value }, { relaxed: false }));

describe('planUpdate', () => {
  it('sends nothing when nothing was changed, whatever the document holds', () => {
    const stored = store([
      ['whole', double(1)],
      ['zero', double(-0)],
      ['none', double(NaN)],
      ['low', double(-Infinity)],
      ['huge', double(1e20)],
      ['long', Long.fromNumber(5)],
      ['bytes', new Binary(Buffer.alloc(500, 7))],
      ['pattern', new BSONRegExp('(?i)a/b', 'x')],
      ['empty', new BSONRegExp('', '')],
      ['symbol', new BSONSymbol('s')],
      ['code', new Code('return x', { x: double(1) })],
      ['low key', new MinKey()],
      ['high.key', new MaxKey()],
      ['2', 'b'],
      [
        '1',
        new Map<string, unknown>([
          ['$ref', 'users'],
          ['$id', int(1)],
          ['10', 1],
          ['9', 2],
        ]),
      ],
    ]);

    expect(change(stored, (text) => text)).toBeNull();
    expect(change(stored, (text) => text.replaceAll('\n', '\n\t '))).toBeNull();
  });

  it.each([
    [int(5), '6', int(6)],
    [int(5), '3000000000', Long.fromNumber(3_000_000_000)],
    [int(5), '5.5', double(5.5)],
    [double(5), '6', double(6)],
    [Long.fromNumber(5), '6', Long.fromNumber(6)],
    [Long.fromNumber(5), '1e18', Long.fromString('1000000000000000000')],
    [Decimal128.fromString('1.10'), '2.50', Decimal128.fromString('2.50')],
    [double(5), 'NumberInt(5)', int(5)],
    [int(5), '"5"', '5'],
    ['5', '5', int(5)],
    ['5', '3000000000', double(3_000_000_000)],
  ])('keeps the type of a number when it can: %s to %s', (before, typed, after) => {
    const stored = store([['n', before]]);
    const text = writeEditText(stored).replace(/n: .*/, `n: ${typed}`);

    expect(change(stored, () => text)).toEqual(setTo({ n: after }));
  });

  it('changes nothing next to a changed value', () => {
    const stored = store([
      [
        'a',
        new Map<string, unknown>([
          ['2', double(1)],
          ['1', Long.fromNumber(7)],
          ['x', 'old'],
        ]),
      ],
    ]);

    const sent = planUpdate(stored, writeEditText(stored).replace('"old"', '"new"'));

    const expected = toStored(
      new Map<string, unknown>([
        ['2', double(1)],
        ['1', Long.fromNumber(7)],
        ['x', 'new'],
      ]),
    );
    const set = readStoredDocument(toStored(sent?.update).bytes).fields[0]?.value;
    expect(set?.kind === 'document' && set.fields[0]?.value.bytes.equals(expected.bytes)).toBe(true);
  });

  it.each<[string, [unknown, string, unknown]]>([
    ['removed at the start', [[int(1), double(2), double(3)], '[2, 3]', [double(2), double(3)]]],
    ['moved', [[int(1), double(2)], '[2, 1]', [double(2), int(1)]]],
    ['one removed and one added', [[int(1), double(2), double(3)], '[2, 3, 4]', [double(2), double(3), int(4)]]],
    ['added to numbers of one type', [[double(1), double(2)], '[1, 2, 3]', [double(1), double(2), double(3)]]],
    ['changed in place', [[int(1), double(1), int(3)], '[1, 1, 4]', [int(1), double(1), int(4)]]],
  ])('knows the items of a list again: %s', (_case, [before, typed, after]) => {
    const stored = store([['list', before]]);

    expect(change(stored, () => `{ _id: 1, list: ${typed} }`)).toEqual(setTo({ list: after }));
  });

  it.each([
    ['equal looks', [int(1), double(1)], '[1]'],
    [
      'an item removed and its neighbour changed',
      [
        { sku: 'a', price: int(5), qty: 1 },
        { sku: 'b', price: double(5), qty: 2 },
        { sku: 'c', price: double(5), qty: 2 },
      ],
      '[{ sku: "b", price: 5, qty: 3 }, { sku: "c", price: 5, qty: 2 }]',
    ],
  ])('refuses to guess the type of an item: %s', (_case, before, typed) => {
    const stored = store([['list', before]]);

    expect(() => planUpdate(stored, `{ _id: 1, list: ${typed} }`)).toThrow('Do it in two steps');
  });

  it('knows which of two items was moved and changed', () => {
    const stored = store([
      [
        'list',
        [
          { sku: 'a', price: int(5), qty: 1 },
          { sku: 'b', price: double(5), qty: 2 },
        ],
      ],
    ]);
    const swapped = '[{ sku: "b", price: 5, qty: 3 }, { sku: "a", price: 5, qty: 4 }]';

    expect(() => planUpdate(stored, `{ _id: 1, list: ${swapped} }`)).toThrow('Do it in two steps');
  });

  it('keeps the value of a field that gets another name', () => {
    const stored = store([['old', double(1)]]);

    const sent = change(stored, (text) => text.replace('old', 'renamed'));

    expect(sent).toEqual({ $set: { renamed: { $numberDouble: '1.0' } }, $unset: { old: '' } });
  });

  it.each([
    ['{ _id: 1, a: 1, a: 2 }', 'The field "a" is there twice'],
    ['{ _id: 1, a: { b: 1, "b": 2 } }', 'The field "b" is there twice'],
    ['{ _id: 2, a: 1 }', '_id of a document cannot be changed'],
    ['{ a: 1 }', '_id of a document cannot be changed'],
    ['{ _id: Double(1), a: 1 }', '_id of a document cannot be changed'],
    ['[1]', 'between braces'],
    ['', 'Something is missing'],
    ['{ _id: 1, a: 1 } x', 'something after the end'],
    ['{ _id: 1, a: 1e999 }', 'too large'],
    ['{ _id: 1, a: 0xfffffffffffffffff }', 'too large'],
    ['{ _id: 1, a: { "x\\u0000y": 1 } }', 'cannot hold a zero'],
    ['{ _id: 1, a: MinKey() }', 'not understood'],
    ['{ _id: 1, a: [1, , 2] }', 'empty place'],
    ['{ b: 2, _id: 1, a: 1 }', 'order of the fields'],
    ['{ _id: 1, a: 1, b: 2, $where: 1 }', 'because of its name'],
    ['{ _id: 1, a: 1, b: 2, "a.b": 1 }', 'because of its name'],
    ['{ _id: 1, a: 1, b: 2, "": 1 }', 'because of its name'],
  ])('refuses %s', (text, message) => {
    const stored = store([
      ['a', int(1)],
      ['b', int(2)],
    ]);

    expect(() => planUpdate(stored, text)).toThrow(expect.objectContaining({ code: 'DATABASE_CHANGE_REFUSED' }));
    expect(() => planUpdate(stored, text)).toThrow(message);
  });

  it.each([
    ['undefined', 6, Buffer.alloc(0)],
    ['a date out of range', 9, Buffer.from('ffffffffffffff7f', 'hex')],
    ['a pointer', 12, Buffer.concat([Buffer.from([2, 0, 0, 0]), Buffer.from('u\0'), Buffer.alloc(12, 1)])],
    ['a text that is not valid', 2, Buffer.from([2, 0, 0, 0, 0xff, 0])],
  ])('leaves %s alone, and does not change it', (_case, type, bytes) => {
    const stored = storeRaw(type, bytes);
    const text = writeEditText(stored);

    expect(canBeSent(stored)).toBe(false);
    expect(change(stored, () => text.replace('n: 5', 'n: 6'))).toEqual(setTo({ n: int(6) }));
    expect(() => planUpdate(stored, text.replace(/old: .*/, 'old: 1,'))).toThrow('old kind of value');
    expect(JSON.stringify(planDelete(stored))).toContain('"$type":"$old"');
  });
});

describe('planInsert', () => {
  it('writes numbers as the shell does, and puts the _id first', () => {
    const document = planInsert('{ b: 1, "1": 1.5, big: 3000000000, zero: -0, long: NumberLong(1) }', () => 'made');

    expect([...toSendableFields(document)]).toEqual([
      ['_id', 'made'],
      ['b', int(1)],
      ['1', double(1.5)],
      ['big', double(3_000_000_000)],
      ['zero', double(-0)],
      ['long', Long.fromNumber(1)],
    ]);
  });
});
