import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { PipelineView } from '@renderer/database/documents/pipeline-view.js';
import { RelationsView } from '@renderer/database/relations/relations-view.js';
import { TableStructureView } from '@renderer/database/table-structure-view.js';
import type { DatabaseSchema } from '@shared/database.js';
import { installDesktop } from '../support/fake-desktop.js';
import { show } from '../support/show.js';

vi.hoisted(() => {
  // Read once, when the settings of the diagram are loaded.
  window.matchMedia = (media) =>
    Object.assign(new EventTarget(), {
      matches: false,
      media,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
    });
});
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

const REF = { sessionId: 's1', loginId: 'l1' };
const SOURCE = { ...REF, tabId: 't1' };
const column = (name: string, isPrimary = false) => ({ name, type: 'int', isPrimary });
const SCHEMA: DatabaseSchema = {
  tables: [
    { name: 'cities', columns: [column('id', true)] },
    { name: 'orders', columns: [column('id', true), column('city_id')] },
    { name: 'logs', columns: [column('order_id')] },
  ],
  relations: [
    {
      table: 'orders',
      columns: ['city_id'],
      targetTable: 'cities',
      targetColumns: ['id'],
      isOneToOne: false,
      isGuessed: false,
    },
    {
      table: 'logs',
      columns: ['order_id'],
      targetTable: 'orders',
      targetColumns: ['id'],
      isOneToOne: false,
      isGuessed: true,
    },
  ],
};

describe('RelationsView', () => {
  const cardOf = (name: string): HTMLElement => screen.getByTitle(name);

  it('shows the tables around one, then the whole database, and opens the one that is double-clicked', async () => {
    installDesktop({ 'database:schema': () => SCHEMA });
    const onOpenTable = vi.fn();
    const { user } = show(<RelationsView source={SOURCE} database="shop" table="cities" onOpenTable={onOpenTable} />);
    await screen.findByTitle('orders', {}, { timeout: 10_000 });
    expect(screen.getByText('1 relation')).toBeDefined();
    expect(screen.queryByTitle('logs')).toBeNull();
    expect(screen.queryByText('Guessed from names')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Whole database' }));
    expect(await screen.findByTitle('logs')).toBeDefined();
    expect(screen.getByText('2 relations')).toBeDefined();
    expect(screen.getByText('Guessed from names')).toBeDefined();
    expect(
      within(cardOf('orders').parentElement ?? document.body).getByLabelText('Points to another table'),
    ).toBeDefined();

    fireEvent.doubleClick(cardOf('logs'));
    expect(onOpenTable).toHaveBeenCalledExactlyOnceWith('logs');
  });

  it('remembers the direction and the lights for the next time', async () => {
    installDesktop({ 'database:schema': () => SCHEMA });
    const { user } = show(<RelationsView source={SOURCE} database="shop" table={null} onOpenTable={vi.fn()} />);
    const down = await screen.findByRole('button', { name: 'From top to bottom' });
    const lights = screen.getByRole('button', { name: 'Animate' });
    expect(lights.getAttribute('aria-pressed')).toBe('true');

    await user.click(down);
    await user.click(lights);

    expect(down.getAttribute('aria-pressed')).toBe('true');
    expect(lights.getAttribute('aria-pressed')).toBe('false');
    expect(Object.values(localStorage)).toEqual(expect.arrayContaining(['down', 'off']));
  });

  it('says why there is nothing to draw', async () => {
    const desktop = installDesktop({ 'database:schema': () => SCHEMA });
    const { showAgain } = show(<RelationsView source={SOURCE} database="shop" table="a_view" onOpenTable={vi.fn()} />);
    expect(await screen.findByText('Views have no relations of their own.')).toBeDefined();

    desktop.answer({
      'database:schema': () => {
        throw new RequestError('DATABASE_TOO_SLOW', 'internal text');
      },
    });
    showAgain(<RelationsView source={SOURCE} database="other" table={null} onOpenTable={vi.fn()} />);
    expect((await screen.findByRole('alert')).textContent).toContain('took too long');
  });
});

describe('TableStructureView', () => {
  it('shows columns and indexes, or why it cannot', async () => {
    const grid = (name: string, value: string) => ({
      columns: [{ name, isNumber: false }],
      rows: [[value]],
      isCut: false,
      milliseconds: 1,
      shortenedCells: [],
    });
    const desktop = installDesktop({
      'database:structure': () => ({ columns: grid('Field', 'city_id'), indexes: grid('Key_name', 'PRIMARY') }),
    });
    const { showAgain } = show(<TableStructureView source={SOURCE} name={{ database: 'shop', table: 'orders' }} />);
    expect(await screen.findByText('city_id')).toBeDefined();
    expect(screen.getByText('PRIMARY')).toBeDefined();

    desktop.answer({
      'database:structure': () => {
        throw new RequestError('DATABASE_FAILED', 'SHOW command denied');
      },
    });
    showAgain(<TableStructureView source={SOURCE} name={{ database: 'shop', table: 'secret' }} />);
    expect((await screen.findByRole('alert')).textContent).toBe('SHOW command denied');
  });
});

describe('PipelineView', () => {
  it('runs what is written, and exports what was run', async () => {
    const page = { documents: ['{ a: 1 }'], ids: [], grid: { columns: [], rows: [] }, isCut: true, milliseconds: 3 };
    const desktop = installDesktop({
      'database:documents': () => page,
      'database:export-documents': () => ({ rowCount: 1500 }),
    });
    const name = { database: 'shop', table: 'orders' };
    const { user } = show(<PipelineView source={SOURCE} name={name} isActive />);
    const editor = await screen.findByLabelText('Query');
    expect(screen.getByRole('button', { name: /^Export/ })).toHaveProperty('disabled', true);
    fireEvent.change(editor, { target: { value: '[{ $limit: 1 }]' } });

    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true });
    expect(await screen.findByText('First 1 documents in 3 ms')).toBeDefined();
    fireEvent.change(editor, { target: { value: '[]' } });
    await user.click(screen.getByRole('button', { name: /^Export/ }));

    const query = { type: 'aggregate', pipeline: '[{ $limit: 1 }]' };
    expect(desktop.requestsTo('database:documents')).toEqual([{ ...REF, ...name, query, page: 0 }]);
    await waitFor(() => {
      expect(screen.getByText('1,500 documents saved')).toBeDefined();
    });
    expect(desktop.requestsTo('database:export-documents')).toEqual([{ ...REF, ...name, query }]);
  });
});
