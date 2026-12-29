import { Binary, BSONRegExp, Code, DBRef, Decimal128, Double, Int32, Long, ObjectId, Timestamp, UUID } from 'mongodb';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { formatShellText } from '@main/database/mongo/format-shell-text.js';
import { parseShellText } from '@main/database/mongo/parse-shell-text.js';
import { readQuery } from '@main/database/mongo/read-query.js';

const ID = '65a1b2c3d4e5f60718293a4b';

describe('parseShellText', () => {
  it('reads what people write in the shell', () => {
    const text = `{ _id: ObjectId("${ID}"), 'user.name': /^ana/i, total: { $gt: -5.5 }, tags: ["a", null, true],
      made: { $lt: ISODate("2026-01-02") }, views: NumberLong("9007199254740993"), price: NumberDecimal("1.10") }`;

    expect(parseShellText(text)).toEqual({
      _id: new ObjectId(ID),
      'user.name': new BSONRegExp('^ana', 'i'),
      total: { $gt: -5.5 },
      tags: ['a', null, true],
      made: { $lt: new Date('2026-01-02T00:00:00Z') },
      views: Long.fromString('9007199254740993'),
      price: Decimal128.fromString('1.10'),
    });
  });

  it('takes ISODate without a time zone for the time in Greenwich, like the shell', () => {
    // Elsewhere the two would be the same, and prove nothing.
    vi.stubEnv('TZ', 'Europe/Bucharest');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const expected = new Date('2026-12-28T10:00:00Z');
    for (const text of ['2026-12-28T10:00:00', '2026-12-28 10:00', '2026-12-28T10:00:00Z', '2026-12-28T12:00:00+02:00'])
      expect(parseShellText(`ISODate("${text}")`), text).toEqual(expected);
    expect(parseShellText('new Date("2026-12-28T12:00:00")')).toEqual(expected);
  });

  it.each([
    'process.exit()',
    '{ a: process }',
    '{ a: (() => 1)() }',
    '{ a: constructor("return 1") }',
    '{ a: toString() }',
    '{ [x]: 1 }',
    '{ ...x }',
    '{ a }',
    '{ get a() { return 1 } }',
    '{ a: `x` }',
    '{ a: 1 + 1 }',
    '{} , {}',
    '{ a: 1',
    '{ a: ObjectId("no") }',
    '{ a: 9007199254740993 }',
    '{ a: NumberLong(9007199254740993) }',
    '{ a: HexData(0, "0") }',
    '{ a: ISODate("no") }',
    '{ a: ISODate("room 5") }',
    '{ a: ISODate("2026-02-31") }',
    '{ a: NumberInt("abc") }',
    '{ a: NumberInt(5.5) }',
    '{ a: NumberInt(2147483648) }',
    '{ a: Double("abc") }',
    '{ a: Double("") }',
    '{ a: Double("1e999") }',
    '{ a: BSONRegExp(5) }',
    '['.repeat(50_000),
  ])('refuses everything that is not a value: %s', (text) => {
    expect(() => parseShellText(text)).toThrow();
  });

  it('reads numbers and patterns that need a call', () => {
    expect(parseShellText('[Double(5), NumberDouble("-2.5e3"), Double("NaN"), NumberInt("-7")]')).toEqual([
      new Double(5),
      new Double(-2500),
      new Double(NaN),
      new Int32(-7),
    ]);
    expect(parseShellText('BSONRegExp("(?i)a/b", "x")')).toEqual(new BSONRegExp('(?i)a/b', 'x'));
    expect(parseShellText('ISODate("2024-02-29")')).toEqual(new Date('2024-02-29T00:00:00Z'));
  });

  it('keeps a field called __proto__ a field', () => {
    const value = parseShellText('{ "__proto__": { polluted: true } }');

    expect(value).not.toHaveProperty('polluted');
    expect(JSON.stringify(value)).toBe('{"__proto__":{"polluted":true}}');
  });
});

describe('formatShellText', () => {
  it('writes values that can be pasted back', () => {
    const document = {
      _id: new ObjectId(ID),
      'odd name': 'line\nbreak "ș"',
      big: Long.fromString('9007199254740993'),
      small: Long.fromNumber(5),
      price: Decimal128.fromString('1.10'),
      made: new Date('2026-01-02T03:04:05.006Z'),
      key: new UUID('0189d4c2-7c1e-7a4b-9f43-0123456789ab'),
      pattern: new BSONRegExp('^a', 'i'),
      list: [1, { a: null }],
      raw: new Binary(Buffer.from([0, 255])),
      at: new Timestamp({ t: 5, i: 2 }),
      empty: {},
      none: [],
    };

    expect(parseShellText(formatShellText(document))).toEqual({ ...document, small: 5 });
  });

  it('shows only the start of long bytes', () => {
    expect(formatShellText(new Binary(Buffer.alloc(100)))).toMatch(/^HexData\(0, "0{64}… \(100 bytes\)"\)$/);
  });
});

describe('readQuery', () => {
  it.each([
    '[{ $out: "copy" }]',
    '[{ $match: {} }, { "$merge": { into: "copy" } }]',
    '{ $out: "copy" }',
    '[{ $facet: { a: [{ $merge: "copy" }] } }]',
    '[{ "\\u0024out": "copy" }]',
  ])('refuses a pipeline that writes: %s', (pipeline) => {
    expect(() => readQuery({ type: 'aggregate', pipeline })).toThrow(
      expect.objectContaining({ code: 'DATABASE_READ_ONLY' }),
    );
  });

  it('explains mistakes', () => {
    const find = (filter: string, sort = '') => readQuery({ type: 'find', filter, sort });

    expect(() => find('{ status: new_one }')).toThrow('The filter is not valid. Text needs quotes: "new_one"');
    expect(() => find('{ a: new }')).toThrow('Something is wrong near: }');
    expect(() => find('{ a: 1')).toThrow('Something is missing at the end');
    expect(() => find('[1]')).toThrow('between braces');
    expect(() => find('', '{ a: "up" }')).toThrow('Sort by "a" with 1');
    expect(find(' ')).toEqual({ type: 'find', filter: {}, sort: null });
  });

  it('shows what a reference points to, and the text of stored code', () => {
    expect(formatShellText(new DBRef('users', new ObjectId(ID)))).toBe(`DBRef("users", ObjectId("${ID}"))`);
    expect(formatShellText(new Code('return 1'))).toBe('Code("return 1")');
  });
});
