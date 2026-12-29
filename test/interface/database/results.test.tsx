import { screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { CollectionView } from '@renderer/database/documents/collection-view.js';
import { DocumentList } from '@renderer/database/documents/document-list.js';
import { useDocumentLayout } from '@renderer/database/documents/use-document-layout.js';
import { QueryView } from '@renderer/database/query-view.js';
import { TableView } from '@renderer/database/table-view.js';
import type { DatabaseResult, DocumentPage } from '@shared/database.js';
import { installDesktop } from '../support/fake-desktop.js';
import { show } from '../support/show.js';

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

const SOURCE = { tabId: 't1', sessionId: 's1', loginId: 'l1' };
const TABLE = {
  source: SOURCE,
  canChange: false,
  name: { database: 'shop', table: 'orders' },
  view: 'data',
  onChangeView: vi.fn(),
  onOpenRelated: vi.fn(),
  onOpenQuery: vi.fn(),
} as const;
const RESULT: DatabaseResult = {
  columns: [
    { name: 'id', isNumber: true },
    { name: 'details', isNumber: false },
  ],
  rows: [
    ['1', '{"color":"red"}'],
    ['2', null],
  ],
  isCut: true,
  milliseconds: 3,
  shortenedCells: [],
};
const DOCUMENTS: DocumentPage = {
  ids: [],
  documents: ['{\n  total: 5\n}'],
  grid: { columns: [{ name: 'total', isNumber: true }], rows: [['5']] },
  isCut: false,
  milliseconds: 1,
};

describe('TableView', () => {
  it('sorts by a click, up, down and not at all, always from the first page', async () => {
    const desktop = installDesktop({ 'database:rows': () => RESULT });
    const { user } = show(<TableView {...TABLE} />);
    await user.click(await screen.findByRole('button', { name: 'Next page' }));
    await waitFor(() => {
      expect(desktop.requestsTo('database:rows').at(-1)).toMatchObject({ page: 1, sort: null });
    });

    await user.click(screen.getByRole('button', { name: 'id' }));
    await waitFor(() => {
      expect(screen.getByRole('columnheader', { name: 'id' }).getAttribute('aria-sort')).toBe('ascending');
    });
    await user.click(screen.getByRole('button', { name: 'id' }));
    await waitFor(() => {
      expect(desktop.requestsTo('database:rows').slice(-2)).toMatchObject([
        { page: 0, sort: { column: 'id', isDescending: false } },
        { page: 0, sort: { column: 'id', isDescending: true } },
      ]);
    });
    await user.click(screen.getByRole('button', { name: 'id' }));
    expect(screen.getByRole('columnheader', { name: 'id' }).getAttribute('aria-sort')).toBe('none');
  });

  it('says that older rows are on the screen while the next ones are on their way', async () => {
    const next = Promise.withResolvers<DatabaseResult>();
    installDesktop({ 'database:rows': ({ page }) => (page === 0 ? RESULT : next.promise) });
    const { user } = show(<TableView {...TABLE} />);
    expect(await screen.findByText('Rows 1–2')).toBeDefined();

    await user.click(screen.getByRole('button', { name: 'Next page' }));
    expect(await screen.findByText('Loading…')).toBeDefined();
    expect(screen.getByRole('table').parentElement?.getAttribute('aria-busy')).toBe('true');

    next.resolve(RESULT);
    expect(await screen.findByText('Rows 101–102')).toBeDefined();
  });

  it('offers a way back from a column that cannot be sorted', async () => {
    installDesktop({
      'database:rows': ({ sort }) => {
        if (sort) throw new RequestError('DATABASE_FAILED', 'could not identify an ordering operator for type json');
        return RESULT;
      },
    });
    const { user } = show(<TableView {...TABLE} />);
    await user.click(await screen.findByRole('button', { name: 'details' }));

    await user.click(await screen.findByRole('button', { name: 'Show without sorting' }));

    expect(await screen.findByRole('table')).toBeDefined();
  });

  it('opens a cell with its JSON spread out, but not an empty one', async () => {
    installDesktop({ 'database:rows': () => RESULT });
    const { user } = show(<TableView {...TABLE} />);

    await user.dblClick(await screen.findByText('NULL'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.dblClick(screen.getByText('{"color":"red"}'));

    expect(screen.getByRole('dialog', { name: 'details' }).querySelector('pre')?.textContent).toBe(
      '{\n  "color": "red"\n}',
    );
  });
});

describe('QueryView', () => {
  it('runs what was just typed, once', async () => {
    const running = Promise.withResolvers<DatabaseResult>();
    const desktop = installDesktop({ 'database:query': () => running.promise });
    const { user } = show(
      <QueryView
        source={{ sessionId: 's1', loginId: 'l1' }}
        engine="mysql"
        canChange={false}
        database="shop"
        initialSql="SELECT 1"
        isActive
      />,
    );
    const editor = await screen.findByLabelText('Query');

    await user.type(editor, '23{Control>}{Enter}{Enter}{/Control}');

    expect(desktop.requestsTo('database:query')).toEqual([
      { sessionId: 's1', loginId: 'l1', database: 'shop', sql: 'SELECT 123' },
    ]);
    running.resolve(RESULT);
    expect((await screen.findByRole('status')).textContent).toBe('First 2 rows in 3 ms');
  });

  it('exports the query of the result on the screen, not the text typed since', async () => {
    const desktop = installDesktop({
      'database:query': () => RESULT,
      'database:export-query': () => ({ rowCount: 1200 }),
    });
    const { user } = show(
      <QueryView
        source={{ sessionId: 's1', loginId: 'l1' }}
        engine="mysql"
        canChange={false}
        database="shop"
        initialSql="SELECT 1"
        isActive
      />,
    );
    expect(screen.getByRole('button', { name: 'Export CSV' })).toHaveProperty('disabled', true);

    await user.click(screen.getByRole('button', { name: /Run/ }));
    await screen.findByRole('table');
    await user.type(await screen.findByLabelText('Query'), ' oops');
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));

    expect(await screen.findByText('1,200 rows saved')).toBeDefined();
    expect(desktop.requestsTo('database:export-query')).toMatchObject([{ sql: 'SELECT 1' }]);
  });
});

describe('CollectionView', () => {
  beforeEach(() => {
    useDocumentLayout.setState(useDocumentLayout.getInitialState(), true);
  });

  it('shows documents as text or as a table, without asking the server again', async () => {
    const desktop = installDesktop({ 'database:documents': () => DOCUMENTS });
    const { user } = show(<CollectionView {...TABLE} />);
    expect((await screen.findByRole('list', { name: 'Documents' })).textContent).toContain('total: 5');

    await user.click(screen.getByRole('button', { name: 'Table' }));

    expect(screen.getByRole('table', { name: 'Documents' })).toBeDefined();
    expect(desktop.requestsTo('database:documents')).toHaveLength(1);
  });

  it('keeps a filter that was typed but not searched yet when a column is sorted', async () => {
    const desktop = installDesktop({ 'database:documents': () => DOCUMENTS });
    const { user } = show(<CollectionView {...TABLE} />);
    await user.click(await screen.findByRole('button', { name: 'Table' }));
    await user.click(screen.getByLabelText('Filter'));
    await user.paste('{ total: 5 }');

    await user.click(await screen.findByRole('button', { name: 'total' }));

    expect(screen.getByLabelText('Filter')).toHaveProperty('value', '{ total: 5 }');
    expect(desktop.requestsTo('database:documents').at(-1)).toMatchObject({
      query: { type: 'find', filter: '{ total: 5 }', sort: '{ total: 1 }' },
      page: 0,
    });
  });
});

describe('DocumentList', () => {
  it('shows the start of a long document, and the rest on request', async () => {
    const long = Array.from({ length: 3000 }, (_, index) => `  field${index}: ${index}`).join('\n');
    const { user } = show(<DocumentList documents={[long, '{ a: 1 }']} />);
    expect(screen.queryByText('field2999:')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Show all 3,000 lines' }));

    expect(screen.getByText(/field2999:/)).toBeDefined();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
