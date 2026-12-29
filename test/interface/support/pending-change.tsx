import { act, fireEvent, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { vi } from 'vitest';

import { QueryView } from '@renderer/database/query-view.js';
import { TableView } from '@renderer/database/table-view.js';
import { UnsavedPlaceContext } from '@renderer/database/unsaved-changes.js';
import type { DatabaseResult } from '@shared/database.js';
import type { PendingChange } from '@shared/database-changes.js';
import { installDesktop, type FakeDesktop } from './fake-desktop.js';
import { show } from './show.js';

export const CHANGE = 'UPDATE orders SET total = 1';
export const PENDING: PendingChange = { changeId: 'c1', affectedRows: 240, countsTwice: false, milliseconds: 5 };
export const REF = { sessionId: 's1', loginId: 'l1' };
export const PLACE = { tabId: 't1', loginId: 'l1', databaseTabId: 'query-1' };
const RESULT: DatabaseResult = {
  columns: [{ name: 'id', isNumber: true }],
  rows: [['7']],
  isCut: false,
  milliseconds: 3,
  shortenedCells: [],
};
type Answers = Parameters<typeof installDesktop>[0];

/** A query tab whose text is a change, unless told otherwise. */
export const query = (props: { sql?: string; sessionId?: string; canChange?: boolean } = {}): ReactNode => (
  <UnsavedPlaceContext value={PLACE}>
    <QueryView
      source={{ ...REF, sessionId: props.sessionId ?? 's1' }}
      engine="mysql"
      canChange={props.canChange ?? true}
      database="shop"
      initialSql={props.sql ?? CHANGE}
      isActive
    />
  </UnsavedPlaceContext>
);
export const table = (
  <TableView
    source={{ ...REF, tabId: 't2' }}
    canChange
    name={{ database: 'shop', table: 'orders' }}
    view="data"
    onChangeView={vi.fn()}
    onOpenRelated={vi.fn()}
    onOpenQuery={vi.fn()}
  />
);

export const pass = (milliseconds: number): Promise<unknown> => act(() => vi.advanceTimersByTimeAsync(milliseconds));
export const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name });
export const press = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(button(name));
  await pass(10);
};
export const write = (sql: string): void => {
  fireEvent.change(screen.getByLabelText('Query'), { target: { value: sql } });
};
export const finishes = (desktop: FakeDesktop): unknown[] => desktop.requestsTo('database:finish-change');

/** The editor is loaded in real time, everything after that waits for the test. */
export async function open(content: ReactNode, answers: Answers = {}) {
  const desktop = installDesktop({
    'database:run-change': () => PENDING,
    'database:finish-change': () => null,
    'database:query': () => RESULT,
    'database:rows': () => RESULT,
    ...answers,
  });
  const shown = show(content);
  await screen.findByLabelText('Query');
  vi.useFakeTimers();
  await pass(10);
  return { desktop, ...shown };
}

export async function openUndecided(answers: Answers = {}) {
  const opened = await open(query(), answers);
  await press(/^Run/);
  return opened;
}
