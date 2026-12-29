import { describe, expect, it } from 'vitest';

import { findDependents } from '@main/database/sql/writing/dependents.js';
import { toExactNumber } from '@main/database/sql/writing/exact-number.js';
import { mysqlKindOf } from '@main/database/sql/writing/mysql-column-kind.js';
import { isStoredAsTyped } from '@main/database/sql/writing/mysql-stored-value.js';

describe('toExactNumber', () => {
  it.each([
    ['1.50', '01.5'],
    ['1e3', '1000'],
    ['-0', '0.00'],
    ['+7', '7'],
    ['.5', '0.50'],
  ])('takes %s and %s for the same', (left, right) => {
    expect(toExactNumber(left)).toBe(toExactNumber(right));
  });

  it('never rounds, and knows what is no number', () => {
    expect(toExactNumber('9007199254740993')).not.toBe(toExactNumber('9007199254740992'));
    expect(toExactNumber('-1')).not.toBe(toExactNumber('1'));
    expect(['', '.', '1a', '0x10', ' 1', 'NaN'].map(toExactNumber)).toEqual([null, null, null, null, null, null]);
  });
});

describe('mysqlKindOf', () => {
  it.each([
    ['bigint unsigned', 'integer'],
    ['year(4)', 'integer'],
    ['decimal(10,2) unsigned', 'decimal'],
    ['varbinary(16)', 'bytes'],
    ['longblob', 'bytes'],
    ["enum('blob','int')", 'text'],
    ["set('a','b')", 'set'],
    ['point', 'unusable'],
    ['bit(1)', 'unusable'],
    ['varchar(20)', 'text'],
  ])('%s is %s', (type, kind) => {
    expect(mysqlKindOf(type)).toBe(kind);
  });
});

describe('isStoredAsTyped', () => {
  it.each([
    ['decimal', '1.5', '1.50'],
    ['double', '1e3', '1000'],
    ['float', '3.14159265', '3.14159'],
    ['date', '2026-1-5', '2026-01-05'],
    ['datetime', '2026-01-05T10:00', '2026-01-05 10:00:00'],
    ['time', '-1:30', '-01:30:00'],
    ['json', '{"b":1.0,"a":"1"}', '{"a": "1", "b": 1}'],
    ['set', 'b,a', 'a,b'],
    ['text', '', ''],
  ] as const)('accepts for %s that %j becomes %j', (kind, typed, stored) => {
    expect(isStoredAsTyped(kind, typed, stored)).toBe(true);
  });

  it.each([
    ['decimal', '1.555', '1.56'],
    ['integer', '1.5', '2'],
    ['float', '1.555', '1.56'],
    ['date', '2026-01-05 10:00:00', '2026-01-05'],
    ['datetime', '2026-01-05 10:00:00.6', '2026-01-05 10:00:01'],
    ['datetime', '2026-01-05 10:00:00+02:00', '2026-01-05 08:00:00'],
    ['time', '10', '00:00:10'],
    ['json', '12345678901234567890123', '1.2345678901234568e22'],
    ['json', '{"a":1}', '{"a": "1"}'],
    ['text', '2', 'b'],
    ['text', 'abc ', 'abc'],
    ['text', '', null],
    ['text', null, ''],
  ] as const)('notices for %s that %j becomes %j', (kind, typed, stored) => {
    expect(isStoredAsTyped(kind, typed, stored)).toBe(false);
  });
});

describe('findDependents', () => {
  it('follows deleted rows from table to table, and ends in a circle', () => {
    const links = [
      { table: 'orders', target: 'customers', effect: 'delete' },
      { table: 'lines', target: 'orders', effect: 'delete' },
      { table: 'notes', target: 'lines', effect: 'unlink' },
      { table: 'hidden', target: 'notes', effect: 'delete' },
      { table: 'customers', target: 'lines', effect: 'delete' },
    ] as const;

    expect(findDependents('customers', links)).toEqual([
      { table: 'orders', effect: 'delete' },
      { table: 'lines', effect: 'delete' },
      { table: 'notes', effect: 'unlink' },
      { table: 'customers', effect: 'delete' },
    ]);
  });
});
