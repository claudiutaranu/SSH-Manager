import { expect, it, vi } from 'vitest';

import { PendingChangeKeeper } from '@main/database/sql/writing/pending-change.js';
import type { Transactions } from '@main/database/sql/writing/transactions.js';
import type { WriteConnection } from '@main/database/sql/writing/write-connection.js';
import { pretend, standIn } from '@support/stand-in.js';

const LIMITS = { statementMilliseconds: 1000, pendingMilliseconds: 20 };
const COMMAND = {
  database: 'shop',
  inspect: () => ({ sql: 'DELETE FROM people WHERE id = 1', countsTwice: false, changesEveryRow: false }),
};

/** A server on which undoing takes until the test says that it is done. */
function openKeeper() {
  const undone = Promise.withResolvers<boolean>();
  const session = { begin: vi.fn(), quoting: vi.fn(), run: () => Promise.resolve(1), assertStillOpen: vi.fn() };
  const connection = pretend<WriteConnection>({
    during: (work: (given: unknown) => unknown) => Promise.resolve(work(session)),
    onClosed: vi.fn(),
  });
  const end = vi.fn(() => undone.promise);
  const transactions = standIn<Transactions>({ start: () => Promise.resolve(connection), end });
  return { keeper: new PendingChangeKeeper(transactions, LIMITS), end, finishUndoing: undone.resolve };
}

it('waits for an undo that is still going on, instead of saying that a change is undecided', async () => {
  const { keeper, end, finishUndoing } = openKeeper();
  await keeper.run(COMMAND);
  await vi.waitFor(() => {
    expect(end).toHaveBeenCalled();
  });

  const next = keeper.run(COMMAND);
  finishUndoing(true);

  await expect(next).resolves.toMatchObject({ affectedRows: 1 });
});

it('still allows only one of two that waited for the same undo', async () => {
  const { keeper, end, finishUndoing } = openKeeper();
  await keeper.run(COMMAND);
  await vi.waitFor(() => {
    expect(end).toHaveBeenCalled();
  });

  const both = Promise.allSettled([keeper.run(COMMAND), keeper.run(COMMAND)]);
  finishUndoing(true);

  expect((await both).map(({ status }) => status)).toEqual(['fulfilled', 'rejected']);
});

it('refuses another one while the first is undecided', async () => {
  const { keeper } = openKeeper();
  await keeper.run(COMMAND);

  await expect(keeper.run(COMMAND)).rejects.toThrow('Another change is still waiting');
});
