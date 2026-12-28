import { describe, expect, it, onTestFinished } from 'vitest';

import { ADMIN_PASSWORD as MONGO_PASSWORD, hasMongo, startMongo } from '@support/mongo-fixture.js';
import { ADMIN_PASSWORD, hasPostgres, startPostgres } from '@support/postgres-fixture.js';
import { hasSshd, startSshd } from '@support/ssh-fixtures.js';
import { connect, createProfile, createVault } from './launch-app.js';

const PORT = 33_966;
const MONGO_PORT = 33_973;
const SETUP = `
  CREATE TABLE cities (id int PRIMARY KEY, name text);
  CREATE TABLE orders (id int PRIMARY KEY, city_id int REFERENCES cities, total int);
  INSERT INTO cities VALUES (1, 'Sibiu');
  INSERT INTO orders SELECT i, 1, i * 2 FROM generate_series(1, 150) i;
`;

describe.skipIf(!hasPostgres || !hasSshd)('a database in the app', () => {
  it('shows rows, runs a typed query, refuses a change and draws the relations', async () => {
    const postgres = await startPostgres(PORT);
    onTestFinished(() => postgres.stop());
    const admin = await postgres.connect('postgres');
    await admin.query(SETUP);
    await admin.end();
    const { page, pageErrors } = await (await createProfile()).launch();
    await createVault(page);
    await connect(page, await startSshd());

    await page.getByRole('button', { name: 'Database', exact: true }).click();
    await page.getByRole('button', { name: 'PostgreSQL' }).click();
    await page.getByLabel('Port', { exact: true }).fill(String(PORT));
    await page.getByLabel(/^Username/).fill('app');
    await page.getByLabel('Password', { exact: true }).fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.locator('.table-list li button', { hasText: 'orders' }).click();
    await page.getByText('Rows 1–100').waitFor();

    await page.getByRole('button', { name: 'New query' }).click();
    await page.locator('.monaco-editor').click();
    const run = process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter';
    await page.keyboard.type('SELECT sum(total) AS everything FROM orders');
    await page.keyboard.press(run);
    await page.getByRole('cell', { name: '22650' }).waitFor();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
    await page.keyboard.type('DELETE FROM orders');
    await page.keyboard.press(run);
    await page.getByText(/Only queries that read are possible/).waitFor();

    await page.getByRole('button', { name: 'Database diagram' }).click();
    await page.getByText('1 relation', { exact: true }).waitFor();
    await page.locator('.table-card', { hasText: 'cities' }).waitFor();
    await page.locator('.react-flow__edge').waitFor({ state: 'attached' });
    expect(await page.locator('.table-card').count()).toBe(2);

    // The diagram stays open behind the query, and must not take any key away from it.
    await page.getByRole('tab', { name: 'Query 1' }).click();
    await page.locator('.monaco-editor').click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
    await page.keyboard.type('SELECT max(total) AS largest FROM orders');
    await page.keyboard.press(run);
    await page.getByRole('cell', { name: '300', exact: true }).waitFor();
    expect(pageErrors).toEqual([]);
  });
});

describe.skipIf(!hasPostgres || !hasMongo || !hasSshd)('two database servers of one host', () => {
  it('stand next to each other, and keep what is open', async () => {
    const postgres = await startPostgres(PORT);
    onTestFinished(() => postgres.stop());
    const mongo = await startMongo(MONGO_PORT);
    onTestFinished(() => mongo.stop());
    await mongo.admin.db('shop').collection('visits').insertOne({ page: '/' });
    const { page, pageErrors } = await (await createProfile()).launch();
    await createVault(page);
    await connect(page, await startSshd());
    const logIn = async (engine: string, port: number, password: string): Promise<void> => {
      await page.getByRole('button', { name: engine }).click();
      await page.getByLabel('Port', { exact: true }).fill(String(port));
      await page.getByLabel(/^Username/).fill('app');
      await page.getByLabel('Password', { exact: true }).fill(password);
      await page.getByRole('button', { name: 'Connect', exact: true }).click();
    };

    await page.getByRole('button', { name: 'Database', exact: true }).click();
    await logIn('PostgreSQL', PORT, ADMIN_PASSWORD);
    await page.getByText('Database diagram').waitFor();
    await page.getByRole('button', { name: 'Add a database server' }).click();
    await logIn('MongoDB', MONGO_PORT, MONGO_PASSWORD);
    await page.locator('.table-list:visible li button', { hasText: 'visits' }).click();
    await page.getByRole('combobox', { name: 'Database server' }).selectOption('PostgreSQL');
    await page.getByRole('button', { name: 'New query' }).waitFor();
    await page.getByRole('combobox', { name: 'Database server' }).selectOption('MongoDB');

    await page.getByRole('tab', { name: 'visits' }).waitFor();
    expect(pageErrors).toEqual([]);
  });
});
