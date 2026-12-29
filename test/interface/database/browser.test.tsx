import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { RequestError } from '@renderer/api/api-client.js';
import { DatabasePanel } from '@renderer/database/database-panel.js';
import type { DatabaseEngine, DatabaseLoginSummary } from '@shared/database.js';
import { installDesktop, type FakeDesktop } from '../support/fake-desktop.js';
import { show } from '../support/show.js';

vi.mock('@renderer/database/query-editor.js', () => ({
  QueryEditor: ({ initialText }: { initialText: string }) => <textarea aria-label="Query" defaultValue={initialText} />,
}));

const PANEL = <DatabasePanel serverName="shop" source={{ tabId: 't1', sessionId: 's1' }} isVisible isActive />;
const EMPTY = { columns: [], rows: [], isCut: false, milliseconds: 1, shortenedCells: [] };

const idOf = (engine: DatabaseEngine, port = 1): string =>
  `00000000-0000-4000-8000-${`${engine.length}${port}`.padStart(12, '0')}`;
const buildLogin = (engine: DatabaseEngine, port = 1): DatabaseLoginSummary => ({
  id: idOf(engine, port),
  engine,
  hostname: '127.0.0.1',
  port,
  username: 'reader',
  database: '',
  allowsChanges: false,
});

function installDatabase(engine: DatabaseEngine): FakeDesktop {
  return installDesktop({
    'database:logins': () => [buildLogin(engine)],
    'database:overview': () => ({ version: '8.4.3-0ubuntu1', databases: ['shop', 'archive'] }),
    'database:tables': ({ database }) => [
      { name: `${database}_orders`, isView: false, rowCount: 1200 },
      { name: `${database}_big`, isView: true, rowCount: null },
    ],
    'database:rows': () => EMPTY,
    'database:documents': () => ({
      documents: [],
      ids: [],
      grid: { columns: [], rows: [] },
      isCut: false,
      milliseconds: 1,
    }),
  });
}

/** Only the one on the screen. Those of other servers are hidden. */
const chooser = (): HTMLElement => screen.getByRole('combobox', { name: 'Database server' });

const openTabs = (): (string | null)[] => {
  const list = within(screen.getByRole('tablist', { name: 'Tables and queries' }));
  return list.queryAllByRole('tab').map(({ textContent }) => textContent);
};

describe('DatabasePanel', () => {
  it('asks nothing from the database before it is opened', () => {
    const desktop = installDatabase('mysql');
    show(
      <DatabasePanel serverName="shop" source={{ tabId: 't1', sessionId: 's1' }} isVisible={false} isActive={false} />,
    );

    expect(desktop.requestsTo('database:logins')).toEqual([]);
  });

  it('opens a table once, and starts a query with its name', async () => {
    installDatabase('mysql');
    const { user } = show(PANEL);
    const table = await screen.findByRole('button', { name: /^shop_orders/ });

    await user.click(table);
    await user.click(table);
    expect(openTabs()).toEqual(['shop_orders']);

    await user.click(screen.getByRole('button', { name: 'Write a query' }));
    expect(openTabs()).toEqual(['shop_orders', 'Query 1']);
    expect(await screen.findByLabelText('Query')).toHaveProperty(
      'value',
      'SELECT *\nFROM `shop`.`shop_orders`\nLIMIT 100;',
    );

    await user.click(screen.getByRole('button', { name: 'Close Query 1' }));
    expect(openTabs()).toEqual(['shop_orders']);
  });

  it('keeps an open table of one database when another one is chosen', async () => {
    const desktop = installDatabase('postgresql');
    const { user } = show(PANEL);
    await user.click(await screen.findByRole('button', { name: /^shop_orders/ }));

    await user.selectOptions(screen.getByLabelText('Database'), 'archive');
    await user.click(await screen.findByRole('button', { name: /^archive_big/ }));

    expect(openTabs()).toEqual(['shop_orders', 'archive_big']);
    await waitFor(() => {
      expect(desktop.requestsTo('database:rows')).toMatchObject([{ database: 'shop' }, { database: 'archive' }]);
    });
  });

  it('writes pipelines for MongoDB, and has no SQL there', async () => {
    installDatabase('mongodb');
    const { user } = show(PANEL);
    await user.type(await screen.findByLabelText('Find a collection'), 'orders');
    await user.click(await screen.findByRole('button', { name: /^shop_orders/ }));
    expect(screen.queryByRole('button', { name: 'New query' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Write a pipeline' }));

    expect(openTabs()).toEqual(['shop_orders', 'Pipeline 1']);
  });

  it('lets the user correct a login that stopped working', async () => {
    const desktop = installDatabase('mysql');
    desktop.answer({
      'database:overview': () => {
        throw new RequestError('DATABASE_LOGIN_FAILED', 'internal text');
      },
    });
    const { user } = show(PANEL);

    await user.click(await screen.findByRole('button', { name: 'Change login' }));

    expect(screen.getByLabelText(/^Username/)).toHaveProperty('value', 'reader');
    expect(screen.getByText(/Leave empty to keep the saved one/)).toBeDefined();
  });

  it('keeps a query in the database it was opened for', async () => {
    const desktop = installDatabase('postgresql');
    desktop.answer({ 'database:query': () => EMPTY });
    const { user } = show(PANEL);
    await user.click(await screen.findByRole('button', { name: /^shop_orders/ }));
    await user.selectOptions(screen.getByLabelText('Database'), 'archive');

    await user.click(screen.getByRole('button', { name: 'Write a query' }));
    expect(screen.getByText('in shop')).toBeDefined();
    await user.click(screen.getByRole('button', { name: /^Run/ }));

    expect(desktop.requestsTo('database:query')).toMatchObject([{ database: 'shop' }]);
  });

  it('can be tried again when it was opened while the connection was gone', async () => {
    const desktop = installDatabase('mysql');
    desktop.answer({
      'database:logins': () => {
        throw new RequestError('SESSION_NOT_FOUND', 'internal text');
      },
    });
    const { user } = show(PANEL);
    const retry = await screen.findByRole('button', { name: 'Try again' });

    desktop.answer({ 'database:logins': () => [buildLogin('mysql')] });
    await user.click(retry);

    expect(await screen.findByRole('button', { name: /^shop_orders/ })).toBeDefined();
  });

  it('shows several servers of one host, and keeps what is open in each', async () => {
    const desktop = installDatabase('mysql');
    desktop.answer({ 'database:logins': () => [buildLogin('mysql'), buildLogin('mongodb')] });
    const { user } = show(PANEL);
    await user.click(await screen.findByRole('button', { name: /^shop_orders/ }));
    expect(desktop.requestsTo('database:overview')).toMatchObject([{ loginId: idOf('mysql') }]);

    await user.selectOptions(chooser(), 'MongoDB');
    await user.click(await screen.findByRole('button', { name: /^shop_big/ }));
    expect(openTabs()).toEqual(['shop_big']);
    expect(desktop.requestsTo('database:documents')).toMatchObject([{ loginId: idOf('mongodb') }]);

    await user.selectOptions(chooser(), 'MySQL');
    expect(openTabs()).toEqual(['shop_orders']);
  });

  it('says which is which when two are of the same kind', async () => {
    const desktop = installDatabase('mysql');
    desktop.answer({ 'database:logins': () => [buildLogin('mysql', 3306), buildLogin('mysql', 3307)] });
    show(PANEL);

    await screen.findByRole('button', { name: /^shop_orders/ });
    expect(
      within(chooser())
        .getAllByRole('option')
        .map(({ textContent }) => textContent),
    ).toEqual(['MySQL · reader@127.0.0.1:3306', 'MySQL · reader@127.0.0.1:3307']);
  });

  it('adds another server, goes to it, and comes back when it is forgotten', async () => {
    const desktop = installDatabase('mysql');
    const { user } = show(PANEL);
    await screen.findByRole('button', { name: /^shop_orders/ });

    await user.click(screen.getByRole('button', { name: 'Add a database server' }));
    // MySQL is there already, so the next kind is the likely one.
    expect(screen.getByLabelText('Port')).toHaveProperty('value', '5432');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Add a database server' }));
    await user.click(screen.getByRole('button', { name: 'MongoDB' }));
    desktop.answer({
      'database:save-login': () => ({ id: idOf('mongodb') }),
      'database:logins': () => [buildLogin('mysql'), buildLogin('mongodb')],
    });
    await user.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByLabelText('Find a collection')).toBeDefined();
    expect(desktop.requestsTo('database:save-login')).toMatchObject([{ id: null, engine: 'mongodb', port: 27_017 }]);

    await user.click(screen.getByRole('button', { name: 'Change login' }));
    desktop.answer({
      'database:forget-login': () => ({ isForgotten: true }),
      'database:logins': () => [buildLogin('mysql')],
    });
    await user.click(screen.getByRole('button', { name: 'Forget login' }));

    expect(await screen.findByLabelText('Find a table')).toBeDefined();
    expect(desktop.requestsTo('database:forget-login')).toMatchObject([{ loginId: idOf('mongodb') }]);
  });

  it('still offers the others when one server cannot be reached', async () => {
    const desktop = installDatabase('mysql');
    desktop.answer({
      'database:logins': () => [buildLogin('mysql'), buildLogin('mongodb')],
      'database:overview': ({ loginId }) => {
        if (loginId === idOf('mysql')) throw new RequestError('TUNNEL_FAILED', 'internal text');
        return { version: '8.0', databases: ['shop'] };
      },
    });
    const { user } = show(PANEL);
    await screen.findByRole('alert');

    await user.selectOptions(chooser(), 'MongoDB');

    expect(await screen.findByLabelText('Find a collection')).toBeDefined();
  });

  it('keeps what a disconnected tab shows when another tab changes the logins', async () => {
    const desktop = installDatabase('mysql');
    const { user } = show(
      <>
        <section aria-label="here">{PANEL}</section>
        <section aria-label="disconnected">
          <DatabasePanel serverName="shop" source={{ tabId: 't2', sessionId: 's2' }} isVisible isActive={false} />
        </section>
      </>,
    );
    const here = within(screen.getByLabelText('here'));
    const disconnected = within(screen.getByLabelText('disconnected'));
    await disconnected.findByRole('button', { name: /^shop_orders/ });
    await user.click(await here.findByRole('button', { name: 'Change login' }));
    desktop.answer({
      'database:save-login': () => ({ id: idOf('mysql') }),
      'database:logins': ({ sessionId }) => {
        if (sessionId === 's2') throw new RequestError('SESSION_NOT_FOUND', 'internal text');
        return [buildLogin('mysql')];
      },
    });

    await user.click(here.getByRole('button', { name: 'Connect' }));
    await here.findByRole('button', { name: /^shop_orders/ });

    expect(disconnected.queryByText('Connection closed.')).toBeNull();
  });

  it('cannot be cancelled while a login is being saved, because it would be saved anyway', async () => {
    const desktop = installDatabase('mysql');
    const saved = Promise.withResolvers<{ id: string }>();
    desktop.answer({ 'database:save-login': () => saved.promise });
    const { user } = show(PANEL);
    await user.click(await screen.findByRole('button', { name: 'Change login' }));

    await user.click(screen.getByRole('button', { name: 'Connect' }));

    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'Forget login' })).toHaveProperty('disabled', true);
    saved.resolve({ id: idOf('mysql') });
    expect(await screen.findByLabelText('Find a table')).toBeDefined();
  });

  it('stays where it was when the user decides to keep the login', async () => {
    const desktop = installDatabase('mysql');
    desktop.answer({ 'database:forget-login': () => ({ isForgotten: false }) });
    const { user } = show(PANEL);
    await user.click(await screen.findByRole('button', { name: 'Change login' }));

    await user.click(screen.getByRole('button', { name: 'Forget login' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Forget login' })).toHaveProperty('disabled', false);
    });
    expect(desktop.requestsTo('database:logins')).toHaveLength(1);
  });
});
