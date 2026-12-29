import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { useUnsavedStore } from '@renderer/database/unsaved-changes.js';
import {
  CHANGE,
  PLACE,
  REF,
  button,
  finishes,
  open,
  openUndecided,
  pass,
  press,
  query,
  write,
} from '../support/pending-change.js';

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

describe('running a change', () => {
  it('sends changes and queries their own way', async () => {
    const { desktop } = await open(query({ sql: 'SELECT 1' }));
    await press(/^Run/);
    write(CHANGE);
    await press(/^Run/);

    expect(desktop.requestsTo('database:query')).toEqual([{ ...REF, database: 'shop', sql: 'SELECT 1' }]);
    expect(desktop.requestsTo('database:run-change')).toEqual([{ ...REF, database: 'shop', sql: CHANGE }]);
  });

  it('sends everything as a query when changes are not allowed', async () => {
    const { desktop } = await open(query({ canChange: false }));
    await press(/^Run/);

    expect(desktop.requestsTo('database:query')).toMatchObject([{ sql: CHANGE }]);
    expect(desktop.requestsTo('database:run-change')).toEqual([]);
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });

  it('runs a change once, however often the keys are pressed', async () => {
    const { desktop } = await open(query());
    act(() => {
      for (let count = 0; count < 3; count += 1) {
        fireEvent.keyDown(screen.getByLabelText('Query'), { key: 'Enter', ctrlKey: true });
      }
    });
    await pass(10);
    fireEvent.keyDown(screen.getByLabelText('Query'), { key: 'Enter', ctrlKey: true });
    await pass(10);

    expect(desktop.requestsTo('database:run-change')).toHaveLength(1);
    expect(finishes(desktop)).toEqual([]);
  });

  it('asks nothing when the user declined, and shows no error', async () => {
    const { desktop } = await openUndecided({ 'database:run-change': () => null });

    expect(screen.getByText('Nothing was changed')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull();
    expect(button(/^Run/)).toHaveProperty('disabled', false);
    expect(finishes(desktop)).toEqual([]);
  });

  it('shows why a change was refused', async () => {
    await openUndecided({
      'database:run-change': () => {
        throw new RequestError('DATABASE_FAILED', 'Unknown column total');
      },
    });
    expect(screen.getByRole('alert').textContent).toBe('Unknown column total');
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull();
  });
});

describe('an undecided change', () => {
  it('is announced with its locks, blocks Run and leaves the focus where it was', async () => {
    await open(query());
    screen.getByLabelText('Query').focus();
    await press(/^Run/);

    const status = screen.getByRole('status');
    expect(status.textContent).toContain('240 rows changed, not saved yet');
    expect(status.textContent).toContain('locked for everyone else');
    expect(status.contains(screen.getByRole('timer'))).toBe(false);
    expect(document.activeElement).toBe(screen.getByLabelText('Query'));
    expect(button(/^Run/)).toHaveProperty('disabled', true);
    expect(button(/^Run/).title).toContain('Choose “Keep” or “Undo”');
    expect(useUnsavedStore.getState().places).toEqual([PLACE]);
  });

  it.each([
    ['Keep', true, '240 rows saved'],
    ['Undo', false, 'Undone'],
  ])('is finished once by a double click on %s', async (name, isKept, text) => {
    const { desktop } = await openUndecided();
    const [chosen, other] = [button(name), button(isKept ? 'Undo' : 'Keep')];
    act(() => {
      for (const target of [chosen, chosen, other]) fireEvent.click(target);
    });
    await pass(10);

    expect(finishes(desktop)).toEqual([{ ...REF, changeId: 'c1', isKept }]);
    expect(screen.getByText(text)).toBeDefined();
    expect(button(/^Run/)).toHaveProperty('disabled', false);
    expect(useUnsavedStore.getState().places).toEqual([]);
  });

  it('counts down and is undone by the main process at the end', async () => {
    const { desktop } = await openUndecided();
    await pass(18_000);
    expect(screen.getByRole('timer').textContent).toBe('Undone in 0:42');
    await pass(42_000);

    expect(screen.getByText('Undone, because nobody kept it in time')).toBeDefined();
    expect(finishes(desktop)).toEqual([]);
  });

  it('is over after the computer slept, even when Keep is pressed before the next tick', async () => {
    const { desktop } = await openUndecided();
    vi.setSystemTime(Date.now() + 3_600_000);
    fireEvent.click(button('Keep'));

    expect(screen.getByText('Undone, because nobody kept it in time')).toBeDefined();
    expect(finishes(desktop)).toEqual([]);
  });

  it('notices with the next tick that the computer slept', async () => {
    await openUndecided();
    vi.setSystemTime(Date.now() + 3_600_000);
    await pass(300);
    expect(screen.getByText('Undone, because nobody kept it in time')).toBeDefined();
  });

  it('says that the time was over when the main process says so', async () => {
    await openUndecided({
      'database:finish-change': () => {
        throw new RequestError('DATABASE_CHANGE_EXPIRED', 'Too late');
      },
    });
    await press('Keep');
    expect(screen.getByText('Undone, because nobody kept it in time')).toBeDefined();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('never says that it was kept when that failed', async () => {
    await openUndecided({
      'database:finish-change': () => {
        throw new RequestError('DATABASE_CHANGE_UNKNOWN', 'The connection was lost');
      },
    });
    await press('Keep');

    expect(screen.getByRole('alert').textContent).toContain('The connection was lost');
    expect(screen.getByRole('alert').textContent).toContain('Look at the data');
    expect(screen.queryByText(/rows saved/)).toBeNull();
  });

  it('leaves the last result and its export as they were', async () => {
    const { desktop } = await open(query({ sql: 'SELECT 1' }), {
      'database:export-query': () => ({ rowCount: null }),
    });
    await press(/^Run/);
    write(CHANGE);
    await press(/^Run/);
    await press('Keep');
    await press('Export CSV');

    expect(screen.getByRole('table', { name: 'Result' })).toBeDefined();
    expect(desktop.requestsTo('database:export-query')).toMatchObject([{ sql: 'SELECT 1' }]);
  });
});
