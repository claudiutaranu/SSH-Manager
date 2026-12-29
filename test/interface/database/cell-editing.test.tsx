import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import type { DatabaseCell } from '@shared/database.js';
import {
  buildColumn,
  buildResult,
  cellOf,
  edit,
  EDITABLE,
  installTable,
  openTable,
  press,
  ROWS,
  rowOf,
  save,
} from './orders-table.js';

/** A table with this one row. */
async function openRow(cells: DatabaseCell[], shortenedCells: [number, number][] = []) {
  const desktop = installTable();
  desktop.answer({ 'database:rows': () => buildResult([cells], { shortenedCells }) });
  const { user } = await openTable();
  const savedValues = async () => {
    await save(user);
    return desktop.requestsTo('database:save-changes').at(-1)?.changes;
  };
  return { user, savedValues };
}

const updateOf = (before: DatabaseCell, after: DatabaseCell) => [
  {
    type: 'update',
    key: { id: '1' },
    before: { id: '1', name: 'apple', note: before, photo: null },
    after: { note: after },
  },
];

describe('one cell', () => {
  it('is reached, changed and left with the keyboard alone', async () => {
    installTable();
    const { user } = await openTable();
    cellOf('1', 'id').focus();

    await user.keyboard('{ArrowRight}{ArrowDown}{Enter}');
    expect(within(cellOf('2', 'name')).getByRole('textbox')).toBe(document.activeElement);
    await user.keyboard('fig{Escape}');
    expect(cellOf('2', 'name').textContent).toBe('pear');
    expect(document.activeElement).toBe(cellOf('2', 'name'));

    await user.keyboard('{Enter}fig{Tab}{Tab}');
    // The photo cannot be changed, so the next one is in the next row.
    expect(screen.getByRole('textbox', { name: 'id' })).toBe(document.activeElement);
    expect(screen.getByDisplayValue('3')).toBe(document.activeElement);
    expect(cellOf('2', 'name').textContent).toBe('fig');
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(within(cellOf('2', 'note')).getByRole('textbox')).toBe(document.activeElement);
    await user.keyboard('{Escape}');
    expect(screen.getByText('1 change')).toBeDefined();
  });

  it('is kept when the user clicks somewhere else, also straight on “Review and save”', async () => {
    const desktop = installTable();
    const { user } = await openTable();
    await user.dblClick(cellOf('2', 'name'));
    await user.keyboard('fig');
    await user.click(cellOf('1', 'name'));
    expect(cellOf('2', 'name').textContent).toBe('fig');

    await user.dblClick(cellOf('2', 'name'));
    await user.keyboard('kiwi');
    await save(user);

    expect(desktop.requestsTo('database:save-changes')).toMatchObject([{ changes: [{ after: { name: 'kiwi' } }] }]);
  });

  it('tells NULL from an empty text, and changes neither by only looking', async () => {
    const { user, savedValues } = await openRow(['1', 'apple', null, null]);
    await user.dblClick(cellOf('1', 'note'));
    expect(screen.getByRole('textbox').getAttribute('placeholder')).toBe('NULL');
    await user.keyboard('{Enter}');
    expect(screen.queryByText('1 change')).toBeNull();

    await user.dblClick(cellOf('1', 'note'));
    await user.keyboard('a{Backspace}');
    expect(screen.getByRole('textbox').getAttribute('placeholder')).toBe('empty text');
    await user.keyboard('{Enter}');

    expect(cellOf('1', 'note').textContent).toBe('');
    expect(cellOf('1', 'note').title).toBe('Before: NULL');
    expect(await savedValues()).toEqual(updateOf(null, ''));
  });

  it.each(['the button', 'the keyboard'])('is set to NULL with %s', async (way) => {
    const { user, savedValues } = await openRow(['1', 'apple', '', null]);
    await user.dblClick(cellOf('1', 'note'));

    if (way === 'the button') await press(user, 'Set NULL');
    else await user.keyboard('{Control>}{Shift>}{Backspace}{/Shift}{/Control}');

    expect(cellOf('1', 'note').textContent).toBe('NULL');
    expect(await savedValues()).toEqual(updateOf('', null));
  });

  it('offers no NULL where the column does not allow it', async () => {
    const { user } = await openRow(['1', 'apple', null, null]);
    await user.dblClick(cellOf('1', 'name'));

    expect(screen.queryByRole('button', { name: 'Set NULL' })).toBeNull();
  });

  it.each([
    ['\n', 'one\ntwo'],
    ['\r\n', 'one\r\ntwo'],
  ])('keeps its line breaks %j', async (lineBreak, text) => {
    const { user, savedValues } = await openRow(['1', 'apple', text, null]);
    await user.dblClick(cellOf('1', 'note'));
    const area = within(screen.getByRole('dialog', { name: 'note' })).getByRole('textbox');
    await press(user, 'Keep');
    expect(screen.queryByText('1 change')).toBeNull();

    await user.dblClick(cellOf('1', 'note'));
    await user.type(screen.getByRole('textbox'), '{Enter}three');
    await press(user, 'Keep');

    expect(area.tagName).toBe('TEXTAREA');
    expect(await savedValues()).toEqual(updateOf(text, `${text}${lineBreak}three`));
  });

  it('moves to the large editor when lines are pasted', async () => {
    const { user, savedValues } = await openRow(['1', 'apple', 'ab', null]);
    await user.dblClick(cellOf('1', 'note'));
    await user.keyboard('{End}');

    fireEvent.paste(screen.getByRole('textbox'), { clipboardData: { getData: () => 'c\nd' } });
    await press(user, 'Keep');

    expect(await savedValues()).toEqual(updateOf('ab', 'abc\nd'));
  });

  it.each([
    { what: 'bytes', column: 'photo', shown: '0xaa', reason: /holds bytes/ },
    { what: 'a value that is not here as a whole', column: 'note', shown: 'long text', reason: /only the start/ },
  ])('says why $what cannot be changed, and still shows it', async ({ column, shown, reason }) => {
    const { user } = await openRow(['1', 'apple', 'long text', '0xaa'], [[0, 2]]);

    await user.dblClick(cellOf('1', column));

    const dialog = within(screen.getByRole('dialog', { name: column }));
    expect(dialog.getByText(reason)).toBeDefined();
    expect(dialog.getByText(shown)).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('refuses rows of which a part of the key is hidden', async () => {
    const desktop = installTable({
      ...EDITABLE,
      columns: [...EDITABLE.columns, buildColumn('part', { isPrimary: true })],
    });
    const { user } = await openTable();
    await user.dblClick(cellOf('1', 'name'));
    expect(screen.getByText(/which row this is/)).toBeDefined();
    expect(within(rowOf('1')).getByRole('checkbox')).toHaveProperty('disabled', true);
    expect(desktop.requestsTo('database:save-changes')).toEqual([]);
  });

  it('asks before all changes are discarded', async () => {
    installTable();
    const { user } = await openTable();
    await edit(user, cellOf('2', 'name'), 'fig');

    await press(user, 'Discard');
    expect(cellOf('2', 'name').textContent).toBe('fig');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Discard' }));

    await waitFor(() => {
      expect(cellOf('2', 'name').textContent).toBe(ROWS[1]?.[1]);
    });
  });
});
