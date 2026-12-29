import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { DatabasePanel } from '@renderer/database/database-panel.js';
import { toGrid } from '@renderer/database/editing/grid-rows.js';
import { NO_EDITS, toggleDeletion, toRowChanges } from '@renderer/database/editing/table-edits.js';
import { useUnsavedStore } from '@renderer/database/unsaved-changes.js';
import type { DatabaseLoginSummary } from '@shared/database.js';
import { installDesktop } from '../support/fake-desktop.js';
import { button, openUndecided, pass } from '../support/pending-change.js';
import { show } from '../support/show.js';
import { buildResult, cellOf, edit, EDITABLE, ROWS } from './orders-table.js';

vi.mock('@renderer/database/query-editor.js', () => ({
  QueryEditor: ({ initialText, onChange }: { initialText: string; onChange: (text: string) => void }) => (
    <textarea
      aria-label="Query"
      defaultValue={initialText}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  ),
}));

afterEach(() => {
  vi.useRealTimers();
  useUnsavedStore.setState(useUnsavedStore.getInitialState(), true);
});

const LOGIN: DatabaseLoginSummary = {
  id: '00000000-0000-4000-8000-000000000051',
  engine: 'mysql',
  hostname: '127.0.0.1',
  port: 3306,
  username: 'app',
  database: '',
  allowsChanges: true,
};

describe('losing or misreporting changes', () => {
  it('asks before a login is saved again whose edits are unsaved in another tab', async () => {
    let logins = [LOGIN];
    const desktop = installDesktop({
      'database:logins': () => logins,
      'database:overview': () => ({ version: '8.4', databases: ['shop'] }),
      'database:tables': () => [{ name: 'fruit', isView: false, rowCount: 3 }],
      'database:rows': () => buildResult(ROWS),
      'database:editable-table': () => EDITABLE,
      'database:save-login': (input) => {
        logins = [{ ...LOGIN, username: input.username }];
        return { id: LOGIN.id };
      },
    });
    const { user } = show(
      <>
        <div data-testid="first">
          <DatabasePanel serverName="shop" source={{ tabId: 't1', sessionId: 's1' }} isVisible isActive />
        </div>
        <div data-testid="second">
          <DatabasePanel serverName="shop" source={{ tabId: 't2', sessionId: 's2' }} isVisible isActive={false} />
        </div>
      </>,
    );
    const first = within(screen.getByTestId('first'));
    const second = within(screen.getByTestId('second'));
    await user.click(await first.findByRole('button', { name: /fruit/ }));
    await first.findByRole('grid');
    await edit(user, cellOf('2', 'name'), 'fig');
    expect(first.getByText('1 change')).toBeDefined();
    expect(useUnsavedStore.getState().places).toHaveLength(1);

    await user.click(await second.findByRole('button', { name: 'Change login' }));
    const username = screen.getByTestId('second').querySelector('input[name="username"]');
    if (!username) throw new Error('No form');
    await user.type(username, '2');
    await user.click(second.getByRole('button', { name: 'Connect' }));

    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(desktop.requestsTo('database:save-login')).toEqual([]);
    expect(first.getByText('1 change')).toBeDefined();

    await user.click(second.getByRole('button', { name: 'Connect' }));
    await user.click(await screen.findByRole('button', { name: 'Lose them and go on' }));
    await waitFor(() => {
      expect(desktop.requestsTo('database:save-login')).toHaveLength(1);
    });
  });

  it('does not call the outcome unknown when the database refused the commit', async () => {
    await openUndecided({
      'database:finish-change': () => {
        throw new RequestError(
          'DATABASE_CHANGE_REFUSED',
          'The database refused: update or delete on table "orders" violates foreign key constraint. Nothing was saved.',
        );
      },
    });
    fireEvent.click(button('Keep'));
    await pass(10);
    await act(() => Promise.resolve());

    expect(screen.getByText(/Nothing was saved/)).toBeDefined();
    expect(screen.queryByText(/It is not known whether the change was saved/)).toBeNull();
  });

  it('tells the main process what it saw of a long text in a row that is deleted', () => {
    const long = `${'a'.repeat(20_000)}…`;
    const result = buildResult([['1', 'apple', long, null]], { shortenedCells: [[0, 2]] });
    const { rows } = toGrid(result, EDITABLE.columns);

    const [change] = toRowChanges(toggleDeletion(NO_EDITS, rows));

    expect(change?.type).toBe('delete');
    expect(Object.keys(change && 'before' in change ? change.before : {})).toContain('note');
  });
});
