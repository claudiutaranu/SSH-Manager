import { describe, expect, it } from 'vitest';

import { toGrid, whyNotEditable, needsLargeEditor, type GridRow } from '@renderer/database/editing/grid-rows.js';
import {
  addRow,
  changeCell,
  countChanges,
  NO_EDITS,
  toggleDeletion,
  toRowChanges,
  type TableEdits,
} from '@renderer/database/editing/table-edits.js';
import { MAX_CHANGES_AT_ONCE, type EditableColumn } from '@shared/database-changes.js';
import type { DatabaseCell, DatabaseResult } from '@shared/database.js';

const buildColumn = (name: string, changes: Partial<EditableColumn> = {}): EditableColumn => ({
  name,
  type: 'text',
  isPrimary: false,
  isNullable: true,
  hasDefault: false,
  isEditable: true,
  ...changes,
});
const COLUMNS = [
  buildColumn('shop', { isPrimary: true }),
  buildColumn('id', { isPrimary: true }),
  buildColumn('name'),
  buildColumn('photo', { isEditable: false }),
];
const load = (rows: DatabaseCell[][], shortenedCells: DatabaseResult['shortenedCells'] = []): readonly GridRow[] =>
  toGrid(
    {
      columns: COLUMNS.map(({ name }) => ({ name, isNumber: false })),
      rows,
      isCut: false,
      milliseconds: 1,
      shortenedCells,
    },
    COLUMNS,
  ).rows;
function first<Item>(items: readonly Item[]): Item {
  const [item] = items;
  if (item === undefined) throw new Error('Nothing there');
  return item;
}
const loadOne = (cells: DatabaseCell[], shortened: DatabaseResult['shortenedCells'] = []): GridRow =>
  first(load([cells], shortened));
const rename = (edits: TableEdits, row: GridRow, value: DatabaseCell): TableEdits =>
  changeCell(edits, { row, column: 'name', value });
const manyRows = (count: number): readonly GridRow[] =>
  load(Array.from({ length: count }, (_, index) => ['a', String(index), 'x', null]));

describe('toGrid', () => {
  it('gives a row the same id wherever it stands, and never the id of another', () => {
    const [one, two] = load([
      ['a', 'b,c', 'x', null],
      ['a,b', 'c', 'x', null],
    ]);
    const [, again] = load([
      ['z', 'z', 'x', null],
      ['a', 'b,c', 'other', null],
    ]);

    expect(one?.id).not.toBe(two?.id);
    expect(again?.id).toBe(one?.id);
  });

  it('has no key for rows that cannot be told apart', () => {
    const doubles = load([
      ['a', '1', 'x', null],
      ['a', '1', 'y', null],
    ]);
    expect(doubles.map(({ key }) => key)).toEqual([null, null]);
    expect(new Set(doubles.map(({ id }) => id)).size).toBe(2);
    expect(loadOne(['a', 'long', 'x', null], [[0, 1]]).key).toBeNull();
    expect(loadOne(['a', null, 'x', null]).key).toBeNull();
  });

  it('has no key when only the start of its bytes is known', () => {
    const columns = [buildColumn('id', { isPrimary: true, isEditable: false })];
    const result = { columns: [], isCut: false, milliseconds: 1, shortenedCells: [] };

    expect(first(toGrid({ ...result, rows: [['0xaabb… (64 bytes)']] }, columns).rows).key).toBeNull();
    expect(first(toGrid({ ...result, rows: [['0xaabb']] }, columns).rows).key).not.toBeNull();
  });
});

describe('whether and how a cell is edited', () => {
  it('leaves a text with different line endings alone', () => {
    const row = loadOne(['a', '1', 'one\r\ntwo\n', null]);

    expect(whyNotEditable(row, { name: 'name', isNumber: false, details: buildColumn('name') })).toMatch(
      /line endings/,
    );
  });

  it.each([
    ['short', false],
    [null, false],
    ['', false],
    ['one\ntwo', true],
    ['{"a":1}', true],
    ['x'.repeat(500), true],
  ])('needs the large editor for %j: %s', (value, isLarge) => {
    expect(needsLargeEditor(value, buildColumn('name'))).toBe(isLarge);
  });
});

describe('changeCell', () => {
  it('keeps the first value that was seen, whatever was loaded since', () => {
    const edits = rename(NO_EDITS, loadOne(['a', '1', 'old', null]), 'mine');
    const next = rename(edits, loadOne(['a', '1', 'theirs', null]), 'mine too');

    expect(toRowChanges(next)).toEqual([
      {
        type: 'update',
        key: { shop: 'a', id: '1' },
        before: { shop: 'a', id: '1', name: 'old', photo: null },
        after: { name: 'mine too' },
      },
    ]);
  });

  it('goes by the old key when the key itself is changed', () => {
    const row = loadOne(['a', '1', 'x', null]);
    const edits = rename(changeCell(NO_EDITS, { row, column: 'id', value: '7' }), row, 'y');

    expect(toRowChanges(edits)).toEqual([
      {
        type: 'update',
        key: { shop: 'a', id: '1' },
        before: { shop: 'a', id: '1', name: 'x', photo: null },
        after: { id: '7', name: 'y' },
      },
    ]);
  });

  it('is nothing any more when the old value is back, but NULL is not an empty text', () => {
    const row = loadOne(['a', '1', null, null]);
    const edits = rename(NO_EDITS, row, '');

    expect(countChanges(edits)).toBe(1);
    expect(countChanges(rename(edits, row, null))).toBe(0);
  });

  it('changes nothing in a row without a key', () => {
    expect(rename(NO_EDITS, loadOne(['a', null, 'x', null]), 'y')).toBe(NO_EDITS);
  });
});

describe('toggleDeletion', () => {
  it('sends the whole row as it was seen, also what is only the start of a value', () => {
    const row = loadOne(['a', '1', 'long', '0xaa… (64 bytes)'], [[0, 2]]);

    expect(toRowChanges(toggleDeletion(NO_EDITS, [row]))).toEqual([
      {
        type: 'delete',
        key: { shop: 'a', id: '1' },
        before: { shop: 'a', id: '1', name: 'long', photo: '0xaa… (64 bytes)' },
      },
    ]);
  });

  it('takes the place of the changes in that row, which return when the row is kept', () => {
    const edits = rename(NO_EDITS, loadOne(['a', '1', 'old', null]), 'mine');
    const refreshed = loadOne(['a', '1', 'theirs', null]);
    const deleted = toggleDeletion(edits, [refreshed]);

    expect(countChanges(deleted)).toBe(1);
    expect(toRowChanges(deleted)).toMatchObject([{ type: 'delete', before: { name: 'old' } }]);
    expect(toRowChanges(toggleDeletion(deleted, [refreshed]))).toEqual(toRowChanges(edits));
  });

  it('removes a new row', () => {
    const edits = addRow(NO_EDITS);

    expect(countChanges(toggleDeletion(edits, edits.additions))).toBe(0);
  });
});

describe('new rows', () => {
  it('leave out what gets its default, also with names that every object has', () => {
    const added = addRow(NO_EDITS);
    const row = first(added.additions);
    expect(row.values.get('constructor')).toBeUndefined();
    const filled = changeCell(rename(added, row, ''), { row, column: 'id', value: '5' });

    expect(toRowChanges(filled)).toEqual([{ type: 'insert', values: { name: '', id: '5' } }]);
    expect(toRowChanges(changeCell(filled, { row, column: 'id', value: undefined }))).toEqual([
      { type: 'insert', values: { name: '' } },
    ]);
  });

  it('come after deleted ones, so they can take over a unique value', () => {
    const edits = toggleDeletion(addRow(NO_EDITS), [loadOne(['a', '1', 'x', null])]);

    expect(toRowChanges(edits).map(({ type }) => type)).toEqual(['delete', 'insert']);
  });
});

describe('the limit of one save', () => {
  it('refuses one more, but still allows changes in rows that count already', () => {
    const rows = manyRows(MAX_CHANGES_AT_ONCE + 1);
    const full = rows.slice(0, MAX_CHANGES_AT_ONCE).reduce((edits, row) => rename(edits, row, 'y'), NO_EDITS);
    const last = rows.slice(-1);

    expect(countChanges(full)).toBe(MAX_CHANGES_AT_ONCE);
    expect(addRow(full)).toBe(full);
    expect(rename(full, first(last), 'y')).toBe(full);
    expect(toggleDeletion(full, last)).toBe(full);
    expect(countChanges(toggleDeletion(full, rows.slice(0, 3)))).toBe(MAX_CHANGES_AT_ONCE);
    expect(rename(full, first(rows), 'z')).not.toBe(full);
  });
});
