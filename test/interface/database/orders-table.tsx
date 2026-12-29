import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { vi } from 'vitest';

import { TableView, type TableViewProps } from '@renderer/database/table-view.js';
import { UnsavedPlaceContext } from '@renderer/database/unsaved-changes.js';
import type { EditableColumn, EditableTable } from '@shared/database-changes.js';
import type { DatabaseCell, DatabaseResult } from '@shared/database.js';
import { installDesktop, type FakeDesktop } from '../support/fake-desktop.js';
import { show } from '../support/show.js';

export const SOURCE = { tabId: 't1', sessionId: 's1', loginId: 'l1' };

export function buildColumn(name: string, changes: Partial<EditableColumn> = {}): EditableColumn {
  return {
    name,
    type: 'varchar(200)',
    isPrimary: false,
    isNullable: true,
    hasDefault: false,
    isEditable: true,
    ...changes,
  };
}

export const EDITABLE: EditableTable = {
  columns: [
    buildColumn('id', { type: 'int', isPrimary: true, isNullable: false, hasDefault: true }),
    buildColumn('name', { isNullable: false }),
    buildColumn('note'),
    buildColumn('photo', { type: 'blob', isEditable: false }),
  ],
  obstacle: null,
  dependents: [],
  followers: [],
};

export function buildResult(rows: DatabaseCell[][], changes: Partial<DatabaseResult> = {}): DatabaseResult {
  const columns = EDITABLE.columns.map(({ name }) => ({ name, isNumber: name === 'id' }));
  return { columns, rows, isCut: false, milliseconds: 1, shortenedCells: [], ...changes };
}

export const ROWS: DatabaseCell[][] = [
  ['1', 'apple', null, '0xaa'],
  ['2', 'pear', '', null],
  ['3', 'plum', 'ripe', null],
];

export function installTable(table: EditableTable = EDITABLE): FakeDesktop {
  return installDesktop({
    'database:rows': ({ sort }) => buildResult(sort?.isDescending === true ? ROWS.toReversed() : ROWS),
    'database:editable-table': () => table,
    'database:preview-changes': ({ changes }) => ({ statements: changes.map(({ type }) => `${type} something`) }),
    'database:save-changes': () => null,
  });
}

/** Waits until rows can be changed. */
export async function openTable(changes: Partial<TableViewProps> = {}): Promise<ReturnType<typeof show>> {
  const props: TableViewProps = {
    source: SOURCE,
    name: { database: 'shop', table: 'fruit' },
    canChange: true,
    view: 'data',
    onChangeView: vi.fn(),
    onOpenRelated: vi.fn(),
    onOpenQuery: vi.fn(),
    ...changes,
  };
  const shown = show(
    <UnsavedPlaceContext value={{ tabId: 't1', loginId: 'l1', databaseTabId: 'fruit' }}>
      <TableView {...props} />
    </UnsavedPlaceContext>,
  );
  await screen.findByRole('grid');
  return shown;
}

/** The row that holds this id, wherever it is. */
export function rowOf(id: string): HTMLElement {
  const row = screen.getAllByRole('row').find((item) => within(item).queryAllByRole('gridcell')[0]?.textContent === id);
  if (!row) throw new Error(`No row ${id}`);
  return row;
}

const COLUMNS = ['id', 'name', 'note', 'photo'];

export function cellIn(row: HTMLElement, column: string): HTMLElement {
  const cell = within(row).getAllByRole('gridcell')[COLUMNS.indexOf(column)];
  if (!cell) throw new Error(`No cell ${column}`);
  return cell;
}

export const cellOf = (id: string, column: string): HTMLElement => cellIn(rowOf(id), column);

/** Double-clicks the cell and types over what is there. */
export async function edit(user: UserEvent, cell: HTMLElement, text: string): Promise<void> {
  await user.dblClick(cell);
  const input = within(cell).getByRole('textbox');
  await user.clear(input);
  await user.type(input, `${text}{Enter}`);
}

export async function press(user: UserEvent, name: string): Promise<void> {
  await user.click(screen.getByRole('button', { name }));
}

export async function save(user: UserEvent): Promise<void> {
  await press(user, 'Review and save');
  await screen.findByRole('list', { name: 'Commands' });
  await press(user, 'Save changes');
}
