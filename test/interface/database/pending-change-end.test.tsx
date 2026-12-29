import { act, fireEvent, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { useUnsavedStore } from '@renderer/database/unsaved-changes.js';
import type { PendingChange } from '@shared/database-changes.js';
import {
  PENDING,
  REF,
  button,
  finishes,
  open,
  openUndecided,
  pass,
  press,
  query,
  table,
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

describe('a change that nobody can decide any more', () => {
  it('is undone once when its tab is closed', async () => {
    const { desktop, showAgain } = await openUndecided();
    showAgain(null);
    await pass(70_000);
    expect(finishes(desktop)).toEqual([{ ...REF, changeId: 'c1', isKept: false }]);
  });

  it('is undone when its tab was closed while it still ran', async () => {
    const running = Promise.withResolvers<PendingChange>();
    const { desktop, showAgain } = await openUndecided({ 'database:run-change': () => running.promise });
    showAgain(null);
    expect(finishes(desktop)).toEqual([]);
    running.resolve(PENDING);
    await pass(10);
    expect(finishes(desktop)).toEqual([{ ...REF, changeId: 'c1', isKept: false }]);
  });

  it('is not touched again when its tab is closed after Keep', async () => {
    const { desktop, showAgain } = await openUndecided();
    fireEvent.click(button('Keep'));
    showAgain(null);
    await pass(10);
    expect(finishes(desktop)).toEqual([{ ...REF, changeId: 'c1', isKept: true }]);
  });

  it('is gone with its connection, and never sent to the next one', async () => {
    const { desktop, showAgain } = await openUndecided();
    showAgain(query({ sessionId: 's2' }));
    await pass(10);

    expect(screen.getByText('Undone, because the connection was lost')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Keep' })).toBeNull();
    expect(finishes(desktop)).toEqual([{ ...REF, changeId: 'c1', isKept: false }]);
  });

  it('stays undecided when React runs every effect twice', async () => {
    const { desktop } = await open(<StrictMode>{query()}</StrictMode>);
    await press(/^Run/);
    expect(finishes(desktop)).toEqual([]);
    await press('Keep');
    expect(finishes(desktop)).toMatchObject([{ isKept: true }]);
    expect(screen.getByText('240 rows saved')).toBeDefined();
  });
});

describe('open tables after a change', () => {
  const both = (
    <>
      {query()}
      {table}
    </>
  );

  it('are read again when it was kept, not when it was undone', async () => {
    const { desktop } = await open(both);
    await press(/^Run/);
    await press('Undo');
    expect(desktop.requestsTo('database:rows')).toHaveLength(1);
    await press(/^Run/);
    await press('Keep');
    expect(desktop.requestsTo('database:rows')).toHaveLength(2);
  });

  it('keep their rows on the screen while they have edits that are not saved', async () => {
    const { desktop } = await open(both);
    act(() => {
      useUnsavedStore
        .getState()
        .mark({ tabId: 't2', loginId: 'l1', databaseTabId: JSON.stringify(['shop', 'orders']) });
    });
    desktop.answer({
      'database:rows': () => {
        throw new RequestError('CLOSED', 'Connection closed');
      },
    });
    await press(/^Run/);
    await press('Keep');

    expect(screen.getByText('240 rows saved')).toBeDefined();
    expect(screen.getByRole('table', { name: 'orders' })).toBeDefined();
    expect(desktop.requestsTo('database:rows')).toHaveLength(1);
  });
});
