import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { useUnsavedStore } from '@renderer/database/unsaved-changes.js';
import { buildResult, cellOf, edit, installTable, openTable, press, save } from './orders-table.js';

describe('saving changes of a table', () => {
  it('keeps everything after a failure, and drops it only when asked', async () => {
    const desktop = installTable();
    desktop.answer({
      'database:save-changes': () => {
        throw new RequestError('DATABASE_ROW_CHANGED', 'Row 2 is different by now');
      },
    });
    const { user } = await openTable();
    await edit(user, cellOf('2', 'name'), 'fig');

    await save(user);
    expect((await screen.findByRole('alert')).textContent).toContain('Row 2 is different by now');
    await press(user, 'Back');
    expect(cellOf('2', 'name').textContent).toBe('fig');

    desktop.answer({ 'database:rows': () => buildResult([['2', 'peach', '', null]]) });
    await save(user);
    await user.click(await screen.findByRole('button', { name: 'Discard mine and reload' }));
    await waitFor(() => {
      expect(cellOf('2', 'name').textContent).toBe('peach');
    });
    expect(screen.queryByText('1 change')).toBeNull();
  });

  it('does not send new rows again when nobody knows whether they were saved', async () => {
    const desktop = installTable();
    desktop.answer({
      'database:save-changes': () => {
        throw new RequestError('DATABASE_CHANGE_UNKNOWN', 'The connection was lost');
      },
    });
    const { user } = await openTable();
    await press(user, 'Add row');
    await save(user);

    await screen.findByText(/Nobody knows whether this was saved/);
    expect(screen.getByRole('button', { name: 'Save changes' })).toHaveProperty('disabled', true);
    await press(user, 'Reload the rows');

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('1 change')).toBeDefined();
    await waitFor(() => {
      expect(desktop.requestsTo('database:rows')).toHaveLength(2);
    });
  });

  it('saves once, stays open meanwhile, and then shows the new rows', async () => {
    const desktop = installTable();
    const saved = Promise.withResolvers<null>();
    desktop.answer({ 'database:save-changes': () => saved.promise });
    const { user } = await openTable();
    await edit(user, cellOf('2', 'name'), 'fig');
    await press(user, 'Review and save');
    await screen.findByText('update something');
    const button = screen.getByRole('button', { name: 'Save changes' });

    // Both before anything is drawn again.
    act(() => {
      button.click();
      button.click();
    });
    await screen.findByText('Saving…');
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    await press(user, 'Close dialog');
    await user.dblClick(cellOf('1', 'name'));

    expect(screen.getByRole('dialog', { name: 'Save 1 change in fruit' })).toBeDefined();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(desktop.requestsTo('database:save-changes')).toHaveLength(1);

    desktop.answer({ 'database:rows': () => buildResult([['2', 'fig', '', null]]) });
    saved.resolve(null);
    expect(await screen.findByText('Saved')).toBeDefined();
    await waitFor(() => {
      expect(screen.queryByText('apple')).toBeNull();
    });
    expect(cellOf('2', 'name').title).toBe('');
    expect(useUnsavedStore.getState().places).toEqual([]);
  });

  it('reads the other pages again after saving, because they can be different too', async () => {
    const desktop = installTable();
    desktop.answer({
      'database:rows': ({ page }) => buildResult([[String(page), 'apple', null, null]], { isCut: page === 0 }),
    });
    const { user } = await openTable();
    await press(user, 'Next page');
    await waitFor(() => cellOf('1', 'name'));
    await edit(user, cellOf('1', 'name'), 'fig');
    await save(user);
    await screen.findByText('Saved');

    desktop.answer({ 'database:rows': () => buildResult([['0', 'pear', null, null]]) });
    await press(user, 'Previous page');

    expect(await screen.findByText('pear')).toBeDefined();
  });
});
