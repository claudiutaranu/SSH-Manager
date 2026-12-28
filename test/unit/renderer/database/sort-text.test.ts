import { describe, expect, it } from 'vitest';

import { findSortedColumn, writeNextSort } from '@renderer/database/documents/sort-text.js';

describe('sorting documents by a click', () => {
  it('goes from ascending to descending to none', () => {
    const first = writeNextSort(null, 'total');
    const second = writeNextSort(findSortedColumn(first, ['total']), 'total');

    expect(first).toBe('{ total: 1 }');
    expect(second).toBe('{ total: -1 }');
    expect(writeNextSort(findSortedColumn(second, ['total']), 'total')).toBe('');
  });

  it('starts again with another column, and quotes odd names', () => {
    expect(writeNextSort({ column: 'total', isDescending: true }, 'odd "name"')).toBe('{ "odd \\"name\\"": 1 }');
    expect(findSortedColumn('{ "odd \\"name\\"": 1 }', ['odd "name"'])).toEqual({
      column: 'odd "name"',
      isDescending: false,
    });
  });

  it('marks no column for a sort that says more', () => {
    for (const text of ['', '{ a: 1, b: -1 }', '{ other: 1 }', '{a:1}']) {
      expect(findSortedColumn(text, ['a', 'b']), text).toBeNull();
    }
  });
});
