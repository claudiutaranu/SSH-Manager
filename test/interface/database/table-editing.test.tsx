import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TableView } from '@renderer/database/table-view.js';
import { useUnsavedStore } from '@renderer/database/unsaved-changes.js';
import type { EditObstacle } from '@shared/database-changes.js';
import { show } from '../support/show.js';
import {
  buildResult,
  cellIn,
  cellOf,
  edit,
  EDITABLE,
  installTable,
  openTable,
  press,
  ROWS,
  rowOf,
  save,
  SOURCE,
} from './orders-table.js';

const nothing = (): void => undefined;
const PEAR = { id: '2', name: 'pear', note: '', photo: null };
const PEAR_TO_FIG = { type: 'update', key: { id: '2' }, before: PEAR, after: { name: 'fig' } };

describe('a table that cannot be changed', () => {
  it('asks nothing about changes without permission, and shows the whole cell', async () => {
    const desktop = installTable();
    const { user } = show(
      <TableView
        source={SOURCE}
        name={{ database: 'shop', table: 'fruit' }}
        canChange={false}
        view="data"
        onChangeView={nothing}
        onOpenRelated={nothing}
        onOpenQuery={nothing}
      />,
    );

    await user.dblClick(await screen.findByRole('cell', { name: 'apple' }));

    expect(within(screen.getByRole('dialog', { name: 'name' })).getByText('apple')).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add row' })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(desktop.requestsTo('database:editable-table')).toEqual([]);
  });

  it.each<[EditObstacle, RegExp]>([
    ['view', /Rows of a view/],
    ['no-primary-key', /no primary key/],
    ['no-transactions', /cannot undo/],
  ])('says why when the obstacle is "%s"', async (obstacle, reason) => {
    installTable({ ...EDITABLE, obstacle });
    const { user } = show(
      <TableView
        source={SOURCE}
        name={{ database: 'shop', table: 'fruit' }}
        canChange
        view="data"
        onChangeView={nothing}
        onOpenRelated={nothing}
        onOpenQuery={nothing}
      />,
    );
    expect(await screen.findByText(reason)).toBeDefined();

    await user.dblClick(screen.getByRole('cell', { name: 'apple' }));

    expect(screen.getByRole('dialog', { name: 'name' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Add row' })).toBeNull();
  });
});

describe('changing rows of a table', () => {
  it('changes the row that was edited, also after sorting and a refresh', async () => {
    const desktop = installTable();
    const { user } = await openTable();
    await edit(user, cellOf('1', 'name'), 'fig');

    await press(user, 'id');
    await press(user, 'id');
    await waitFor(() => {
      expect(screen.getAllByRole('gridcell')[0]?.textContent).toBe('3');
    });
    await press(user, 'Refresh');
    await edit(user, cellOf('3', 'name'), 'kiwi');

    expect(cellOf('1', 'name').textContent).toBe('fig');
    expect(cellOf('1', 'name').title).toBe('Before: apple');
    expect(within(rowOf('1')).getByRole('img', { name: 'Changed' })).toBeDefined();
    expect(cellOf('2', 'name').textContent).toBe('pear');
    expect(desktop.requestsTo('database:save-changes')).toEqual([]);
    await save(user);
    expect(desktop.requestsTo('database:save-changes')).toEqual([
      {
        sessionId: 's1',
        loginId: 'l1',
        database: 'shop',
        table: 'fruit',
        changes: [
          {
            type: 'update',
            key: { id: '1' },
            before: { id: '1', name: 'apple', note: null, photo: '0xaa' },
            after: { name: 'fig' },
          },
          {
            type: 'update',
            key: { id: '3' },
            before: { id: '3', name: 'plum', note: 'ripe', photo: null },
            after: { name: 'kiwi' },
          },
        ],
      },
    ]);
  });

  it('keeps changes of a row that is on another page', async () => {
    const desktop = installTable();
    desktop.answer({
      'database:rows': ({ page }) =>
        page === 0 ? buildResult(ROWS, { isCut: true }) : buildResult([['9', 'x', null, null]]),
    });
    const { user } = await openTable();
    await edit(user, cellOf('2', 'name'), 'fig');
    await user.click(within(rowOf('1')).getByRole('checkbox'));

    await press(user, 'Next page');
    await waitFor(() => rowOf('9'));

    expect(screen.getByText('1 change')).toBeDefined();
    // The ticked row is out of sight, so it must not be deleted from here.
    expect(screen.getByRole('button', { name: 'Delete row' })).toHaveProperty('disabled', true);
    await press(user, 'Previous page');
    await waitFor(() => rowOf('2'));
    expect(cellOf('2', 'name').textContent).toBe('fig');
  });

  it('sends what the user saw, not what a refresh brought since', async () => {
    const desktop = installTable();
    const { user } = await openTable();
    await edit(user, cellOf('2', 'name'), 'fig');
    desktop.answer({ 'database:rows': () => buildResult([['2', 'peach', '', null]]) });

    await press(user, 'Refresh');
    await waitFor(() => {
      expect(cellOf('2', 'name').title).toBe('Before: pear\nNow in the database: peach');
    });

    expect(cellOf('2', 'name').textContent).toBe('fig');
    await save(user);
    expect(desktop.requestsTo('database:save-changes')).toMatchObject([{ changes: [PEAR_TO_FIG] }]);
  });

  it('keeps what was seen when the refresh comes while the cell is still open', async () => {
    const desktop = installTable();
    const { user } = await openTable();
    await user.dblClick(cellOf('2', 'name'));
    await user.clear(screen.getByRole('textbox'));
    await user.type(screen.getByRole('textbox'), 'fig');
    desktop.answer({ 'database:rows': () => buildResult([['1', 'apple', null, null]]) });

    // Not with the mouse, which would close the cell first.
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => {
      expect(screen.queryByRole('textbox')).toBeNull();
    });

    expect(screen.getByText('1 change')).toBeDefined();
    await save(user);
    expect(desktop.requestsTo('database:save-changes')).toMatchObject([{ changes: [PEAR_TO_FIG] }]);
  });

  it('forgets a change when the old value is typed again', async () => {
    installTable();
    const { user } = await openTable();
    await edit(user, cellOf('2', 'name'), 'fig');
    expect(useUnsavedStore.getState().places).toHaveLength(1);

    await edit(user, cellOf('2', 'name'), 'pear');

    expect(screen.queryByText('1 change')).toBeNull();
    expect(useUnsavedStore.getState().places).toEqual([]);
  });

  it('marks rows to be deleted, keeps them after all, and names the tables that lose something', async () => {
    const desktop = installTable({ ...EDITABLE, dependents: [{ table: 'baskets', effect: 'delete' }] });
    const { user } = await openTable();
    await edit(user, cellOf('1', 'name'), 'fig');
    await user.click(within(rowOf('1')).getByRole('checkbox'));
    await user.click(within(rowOf('3')).getByRole('checkbox'));

    await press(user, 'Delete 2 rows');
    expect(within(rowOf('1')).getByRole('img', { name: 'Will be deleted' })).toBeDefined();
    await press(user, 'Keep 2 rows');
    expect(screen.getByText('1 change')).toBeDefined();
    expect(cellOf('1', 'name').textContent).toBe('fig');
    await press(user, 'Delete 2 rows');

    await press(user, 'Review and save');
    expect(await screen.findByText('baskets')).toBeDefined();
    await user.click(await screen.findByRole('button', { name: 'Save changes' }));
    expect(desktop.requestsTo('database:save-changes')).toMatchObject([
      {
        changes: [
          { type: 'delete', key: { id: '1' }, before: { id: '1', name: 'apple', note: null, photo: '0xaa' } },
          { type: 'delete', key: { id: '3' }, before: { id: '3', name: 'plum', note: 'ripe', photo: null } },
        ],
      },
    ]);
  });

  it('names the tables that change together with a changed column, and only then', async () => {
    installTable({ ...EDITABLE, followers: [{ table: 'labels', columns: ['name'] }] });
    const { user } = await openTable();
    await edit(user, cellOf('3', 'note'), 'raw');
    await press(user, 'Review and save');
    await screen.findByRole('button', { name: 'Save changes' });
    expect(screen.queryByText('labels')).toBeNull();
    await press(user, 'Back');

    await edit(user, cellOf('3', 'name'), 'fig');
    await press(user, 'Review and save');

    expect(await screen.findByText('labels')).toBeDefined();
  });

  it('adds a row in which what was left out stays out', async () => {
    const desktop = installTable();
    const { user } = await openTable();
    await press(user, 'Add row');
    const [, added] = screen.getAllByRole('row');
    if (!added) throw new Error('No new row');
    expect(cellIn(added, 'id').textContent).toBe('default');
    expect(cellIn(added, 'name').textContent).toBe('needs a value');
    expect(document.activeElement).toBe(cellIn(added, 'id'));

    await edit(user, cellIn(added, 'name'), 'fig');
    await user.dblClick(cellIn(added, 'note'));
    await user.keyboard('{Enter}');

    await save(user);
    expect(desktop.requestsTo('database:save-changes')).toMatchObject([
      { changes: [{ type: 'insert', values: { name: 'fig' } }] },
    ]);
    expect(desktop.requestsTo('database:save-changes')[0]?.changes[0]).toEqual({
      type: 'insert',
      values: { name: 'fig' },
    });
  });
});
