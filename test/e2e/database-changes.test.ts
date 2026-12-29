import type { Page } from 'playwright-core';
import { describe, expect, it, onTestFinished } from 'vitest';

import { ADMIN_PASSWORD as MONGO_PASSWORD, hasMongo, startMongo } from '@support/mongo-fixture.js';
import { ADMIN_PASSWORD, hasPostgres, startPostgres } from '@support/postgres-fixture.js';
import { hasSshd, startSshd } from '@support/ssh-fixtures.js';
import { connect, createProfile, createVault } from './launch-app.js';

const PORT = 33_975;
const MONGO_PORT = 33_976;
const COMMAND = process.platform === 'darwin' ? 'Meta' : 'Control';
type Login = { engine: string; port: number; password: string };

async function openDatabase(page: Page): Promise<void> {
  await createVault(page);
  await connect(page, await startSshd());
  await page.getByRole('button', { name: 'Database', exact: true }).click();
}

async function logIn(page: Page, { engine, port, password }: Login): Promise<void> {
  await page.getByRole('button', { name: engine }).click();
  await page.getByLabel('Port', { exact: true }).fill(String(port));
  await page.getByLabel(/^Username/).fill('app');
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('checkbox', { name: /^Allow changes/ }).check();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByText('Changes allowed on test server').waitFor();
}

describe.skipIf(!hasPostgres || !hasSshd)('changing a database in the app', () => {
  it('saves an edited cell, never over a newer value, and undoes a query that nobody keeps', async () => {
    const postgres = await startPostgres(PORT);
    onTestFinished(() => postgres.stop());
    const admin = await postgres.connect('postgres');
    onTestFinished(() => admin.end());
    await admin.query(`CREATE TABLE cities (id int PRIMARY KEY, name text);
      INSERT INTO cities VALUES (1, 'Leeds'), (2, 'Turin'), (3, 'Lyon')`);
    const names = async (): Promise<string[]> =>
      (await admin.query<{ name: string }>('SELECT name FROM cities ORDER BY id')).rows.map(({ name }) => name);
    const { page, pageErrors } = await (await createProfile()).launch();
    await openDatabase(page);
    await logIn(page, { engine: 'PostgreSQL', port: PORT, password: ADMIN_PASSWORD });
    const editCell = async (from: string, to: string): Promise<void> => {
      await page.getByText(from, { exact: true }).dblclick();
      await page.keyboard.press(`${COMMAND}+a`);
      await page.keyboard.type(to);
      await page.keyboard.press('Enter');
      await page.getByRole('button', { name: 'Review and save' }).click();
      await page
        .getByText(/UPDATE/)
        .first()
        .waitFor();
      await page.getByRole('button', { name: 'Save changes' }).click();
    };

    await page.locator('.table-list li button', { hasText: 'cities' }).click();
    await editCell('Leeds', "King's Lynn");
    await page.getByText('Saved', { exact: true }).waitFor();
    expect(await names()).toEqual(["King's Lynn", 'Turin', 'Lyon']);

    await admin.query(`UPDATE cities SET name = 'Milan' WHERE id = 2`);
    await editCell('Turin', 'Torino');
    await page.getByRole('button', { name: 'Discard mine and reload' }).click();
    await page.getByText('Milan', { exact: true }).waitFor();
    expect(await names()).toEqual(["King's Lynn", 'Milan', 'Lyon']);

    await page.getByRole('button', { name: 'New query' }).click();
    const run = async (sql: string): Promise<void> => {
      await page.locator('.monaco-editor').click();
      await page.keyboard.press(`${COMMAND}+a`);
      await page.keyboard.type(sql);
      await page.keyboard.press(`${COMMAND}+Enter`);
    };
    await run("UPDATE cities SET name = 'x' WHERE id > 1");
    await page.getByText(/2 rows changed/).waitFor();
    expect(await names()).toEqual(["King's Lynn", 'Milan', 'Lyon']);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByText('Undone', { exact: true }).waitFor();
    expect(await names()).toEqual(["King's Lynn", 'Milan', 'Lyon']);

    await run('DELETE FROM cities WHERE id = 3');
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await page.getByText(/1 row saved/).waitFor();
    expect(await names()).toEqual(["King's Lynn", 'Milan']);
    await run('DROP TABLE cities');
    await page.locator('.error-message, [role=alert]:not(.monaco-alert)').first().waitFor();
    expect(await names()).toHaveLength(2);
    expect(pageErrors).toEqual([]);
  });
});

describe.skipIf(!hasMongo || !hasSshd)('changing a document in the app', () => {
  it('changes one field, and leaves the others exactly as they were', async () => {
    const mongo = await startMongo(MONGO_PORT);
    onTestFinished(() => mongo.stop());
    const orders = mongo.admin.db('shop').collection('orders');
    await orders.insertOne({ status: 'new', total: 12.5, made: new Date(0) });
    const { page, pageErrors } = await (await createProfile()).launch();
    await openDatabase(page);
    await logIn(page, { engine: 'MongoDB', port: MONGO_PORT, password: MONGO_PASSWORD });
    await page.locator('.table-list li button', { hasText: 'orders' }).click();

    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    const text = page.getByRole('dialog').getByRole('textbox');
    await text.fill((await text.inputValue()).replace('"new"', '"paid"'));
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await page.getByRole('dialog').waitFor({ state: 'detached' });

    await page.getByText('"paid"').waitFor();
    expect(await orders.findOne({})).toMatchObject({ status: 'paid', total: 12.5, made: new Date(0) });
    expect(pageErrors).toEqual([]);
  });
});
