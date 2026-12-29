import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, onTestFinished } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { CollectionView } from '@renderer/database/documents/collection-view.js';
import { useDocumentLayout } from '@renderer/database/documents/use-document-layout.js';
import { UnsavedPlaceContext, useUnsavedStore } from '@renderer/database/unsaved-changes.js';
import { installDesktop, type FakeDesktop } from '../support/fake-desktop.js';
import { show } from '../support/show.js';

const NAME = { database: 'shop', table: 'orders' };
const REF = { sessionId: 's1', loginId: 'l1' };
const IDS = ['{"$oid":"65a1b2c3d4e5f60718293a4b"}', '"second"'];
const COMPLETE = '{\n  _id: "second",\n  total: 2,\n  notes: "all of it"\n}';
const PLACE = { tabId: 't1', loginId: 'l1', databaseTabId: 'orders' };

function installOrders(): FakeDesktop {
  return installDesktop({
    'database:documents': () => ({
      documents: ['{\n  total: 1\n}', '{\n  total: 2,\n  notes: "all… (9 characters)"\n}'],
      ids: IDS,
      grid: { columns: [{ name: 'total', isNumber: true }], rows: [['1'], ['2']] },
      isCut: false,
      milliseconds: 1,
    }),
    'database:read-document': () => ({ text: COMPLETE, version: 'v1' }),
    'database:save-document': () => ({ documentId: '"second"' }),
    'database:delete-document': () => null,
  });
}

const showOrders = (canChange = true) =>
  show(
    <UnsavedPlaceContext value={PLACE}>
      <CollectionView
        source={{ ...REF, tabId: 't1' }}
        name={NAME}
        canChange={canChange}
        view="data"
        onChangeView={() => undefined}
        onOpenRelated={() => undefined}
        onOpenQuery={() => undefined}
      />
    </UnsavedPlaceContext>,
  );

const secondCard = async (): Promise<HTMLElement> => {
  const cards = await within(await screen.findByRole('list', { name: 'Documents' })).findAllByRole('listitem');
  const [, second] = cards;
  if (!second) throw new Error('There is no second document');
  return second;
};

const fail = (code: string) => (): never => {
  throw new RequestError(code, 'internal text');
};
const textArea = (): Promise<HTMLElement> => screen.findByRole('textbox', { name: 'Document' });
const write = async (text: string): Promise<void> => {
  fireEvent.change(await textArea(), { target: { value: text } });
};

async function openSecond(): Promise<ReturnType<typeof showOrders>> {
  const shown = showOrders();
  await shown.user.click(within(await secondCard()).getByRole('button', { name: 'Edit' }));
  await textArea();
  return shown;
}

describe('CollectionView', () => {
  it('offers no changes when they are not allowed', async () => {
    installOrders();
    showOrders(false);

    await secondCard();

    for (const name of ['Edit', 'Delete', 'New document']) expect(screen.queryByRole('button', { name })).toBeNull();
  });

  it('says where to edit while documents are shown as a table', async () => {
    installOrders();
    useDocumentLayout.setState({ layout: 'table' });
    onTestFinished(() => {
      useDocumentLayout.setState({ layout: 'json' });
    });
    showOrders();

    expect(await screen.findByText(/To edit or delete, show documents as JSON/)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('edits the complete document, saves that version, and shows the page again', async () => {
    const desktop = installOrders();
    const { user } = await openSecond();
    expect(desktop.requestsTo('database:read-document')).toEqual([{ ...REF, ...NAME, documentId: '"second"' }]);
    expect(await textArea()).toHaveProperty('value', COMPLETE);
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);

    await write(COMPLETE.replace('2', '3'));
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(desktop.requestsTo('database:save-document')).toEqual([
      { ...REF, ...NAME, documentId: '"second"', version: 'v1', text: COMPLETE.replace('2', '3') },
    ]);
    await waitFor(() => {
      expect(desktop.requestsTo('database:documents')).toHaveLength(2);
    });
    expect(useUnsavedStore.getState().places).toEqual([]);
  });

  it('sends a change only once, and stays open until it is answered', async () => {
    const desktop = installOrders();
    let answer: () => void = () => undefined;
    desktop.answer({
      'database:save-document': () =>
        new Promise((resolve) => {
          answer = () => {
            resolve({ documentId: '"second"' });
          };
        }),
    });
    const { user } = await openSecond();
    await write('{ _id: "second" }');

    const save = screen.getByRole('button', { name: 'Save' });
    // Faster than the page can be drawn again.
    fireEvent.click(save);
    fireEvent.click(save);
    await screen.findByRole('button', { name: 'Saving…' });
    await user.click(screen.getByRole('button', { name: 'Close dialog' }));

    expect(desktop.requestsTo('database:save-document')).toHaveLength(1);
    expect(await textArea()).toHaveProperty('value', '{ _id: "second" }');
    answer();
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('asks before a changed text is thrown away', async () => {
    installOrders();
    const { user } = await openSecond();
    expect(useUnsavedStore.getState().places).toEqual([]);
    await write('{ mine: 1 }');
    expect(useUnsavedStore.getState().places).toEqual([PLACE]);

    // What the Escape key does.
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    const question = screen.getByRole('dialog', { name: 'Discard your changes?' });
    await user.click(within(question).getByRole('button', { name: 'Cancel' }));
    expect(await textArea()).toHaveProperty('value', '{ mine: 1 }');

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(useUnsavedStore.getState().places).toEqual([]);
  });

  it('closes at once when nothing was changed', async () => {
    installOrders();
    const { user } = await openSecond();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each(['DATABASE_CHANGE_REFUSED', 'DATABASE_CHANGE_UNKNOWN', 'DATABASE_CLOSED'])(
    'keeps the text when saving fails with %s',
    async (code) => {
      const desktop = installOrders();
      desktop.answer({ 'database:save-document': fail(code) });
      const { user } = await openSecond();
      await write('{ mine: 1 }');

      await user.click(screen.getByRole('button', { name: 'Save' }));

      expect(await screen.findByRole('alert')).toBeDefined();
      expect(await textArea()).toHaveProperty('value', '{ mine: 1 }');
      expect(screen.queryByRole('button', { name: /newest version/ })).toBeNull();
    },
  );

  it('loads the newest version only when the user gives up the own text', async () => {
    const desktop = installOrders();
    desktop.answer({ 'database:save-document': fail('DATABASE_ROW_CHANGED') });
    const { user } = await openSecond();
    await write('{ mine: 1 }');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const loadNewest = await screen.findByRole('button', { name: /newest version/ });

    // It may be deleted by now. Then the own text is all there is.
    desktop.answer({ 'database:read-document': fail('DATABASE_ROW_CHANGED') });
    await user.click(loadNewest);
    expect(await screen.findByRole('alert')).toBeDefined();
    expect(await textArea()).toHaveProperty('value', '{ mine: 1 }');

    desktop.answer({
      'database:read-document': () => ({ text: '{ theirs: 1 }', version: 'v2' }),
      'database:save-document': () => ({ documentId: '"second"' }),
    });
    await user.click(await screen.findByRole('button', { name: /newest version/ }));
    await waitFor(async () => {
      expect(await textArea()).toHaveProperty('value', '{ theirs: 1 }');
    });
    await write('{ both: 1 }');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(desktop.requestsTo('database:save-document').at(-1)).toMatchObject({ version: 'v2', text: '{ both: 1 }' });
    });
  });

  it('reads the document again each time it is opened', async () => {
    const desktop = installOrders();
    const { user } = await openSecond();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    desktop.answer({ 'database:read-document': () => ({ text: '{ newer: 1 }', version: 'v2' }) });

    await user.click(within(await secondCard()).getByRole('button', { name: 'Edit' }));

    expect(await textArea()).toHaveProperty('value', '{ newer: 1 }');
  });

  it('says why a document cannot be opened', async () => {
    const desktop = installOrders();
    desktop.answer({ 'database:read-document': fail('DATABASE_CHANGE_REFUSED') });
    const { user } = showOrders();

    await user.click(within(await secondCard()).getByRole('button', { name: 'Edit' }));

    expect(await screen.findByRole('alert')).toBeDefined();
    expect(screen.queryByRole('textbox', { name: 'Document' })).toBeNull();
  });

  it('adds a document under an _id that is known before, so it cannot be added twice', async () => {
    const desktop = installOrders();
    desktop.answer({ 'database:save-document': fail('DATABASE_CHANGE_UNKNOWN') });
    const { user } = showOrders();
    await secondCard();

    await user.click(screen.getByRole('button', { name: 'New document' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(desktop.requestsTo('database:save-document')).toHaveLength(2);
    });
    const [first, second] = desktop.requestsTo('database:save-document');
    expect(first).toMatchObject({ documentId: null, version: null });
    expect(first?.text).toMatch(/^\{\n {2}_id: ObjectId\("[0-9a-f]{24}"\),/);
    expect(second?.text).toBe(first?.text);
  });

  it('deletes exactly the version that was there when it asked', async () => {
    const desktop = installOrders();
    const { user } = showOrders();
    await user.click(within(await secondCard()).getByRole('button', { name: 'Delete' }));
    const question = await screen.findByRole('dialog', { name: 'Delete this document?' });
    expect(question.textContent).toContain('"second" is deleted from orders');
    expect(desktop.requestsTo('database:delete-document')).toEqual([]);

    const confirm = within(question).getByRole('button', { name: 'Delete document' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(desktop.requestsTo('database:delete-document')).toEqual([
      { ...REF, ...NAME, documentId: '"second"', version: 'v1' },
    ]);
    await waitFor(() => {
      expect(desktop.requestsTo('database:documents')).toHaveLength(2);
    });
  });

  it('tells when a document could not be deleted', async () => {
    const desktop = installOrders();
    desktop.answer({ 'database:delete-document': fail('DATABASE_ROW_CHANGED') });
    const { user } = showOrders();
    await user.click(within(await secondCard()).getByRole('button', { name: 'Delete' }));

    await user.click(await screen.findByRole('button', { name: 'Delete document' }));

    expect(await screen.findByRole('alert')).toBeDefined();
    expect(desktop.requestsTo('database:delete-document')).toHaveLength(1);
  });
});
