import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';

import { _electron, type ElectronApplication, type Page } from 'playwright-core';
import { expect, onTestFinished } from 'vitest';

import type { SshSandbox } from '@support/ssh-fixtures.js';

const PROJECT = join(import.meta.dirname, '../..');
const PATIENCE_MS = 15_000;
export const PASSWORD = 'four random words here';

export type RunningApp = { app: ElectronApplication; page: Page; pageErrors: string[] };
export type Profile = { launch: () => Promise<RunningApp> };

function findElectron(): string {
  // Outside of Electron its package answers with the path of the program.
  const path: unknown = createRequire(import.meta.url)('electron');
  if (typeof path !== 'string') throw new Error('Electron is not installed');
  return path;
}

/** An empty data folder of its own, so a test never touches the vault of whoever runs it. */
export async function createProfile(): Promise<Profile> {
  const directory = await mkdtemp(join(tmpdir(), 'ssh-manager-app-'));
  onTestFinished(() => rm(directory, { recursive: true, force: true }));
  return {
    launch: async () => {
      // An administrator, such as in a container, cannot use the sandbox of the browser.
      const extra = userInfo().uid === 0 ? ['--no-sandbox'] : [];
      const app = await _electron.launch({
        executablePath: findElectron(),
        args: [...extra, PROJECT, `--user-data-dir=${directory}`],
      });
      onTestFinished(() => app.close());
      const page = await app.firstWindow();
      page.setDefaultTimeout(PATIENCE_MS);
      const pageErrors: string[] = [];
      page.on('pageerror', ({ message }) => pageErrors.push(message));
      return { app, page, pageErrors };
    },
  };
}

/** Goes through the first start, up to the empty list of hosts. */
export async function createVault(page: Page): Promise<void> {
  await page.getByLabel('New master password').fill(PASSWORD);
  await page.getByLabel('Repeat password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create vault' }).click();
  await page.locator('.recovery-key span').first().waitFor();
  const groups = await page.locator('.recovery-key span').allTextContents();
  await page.getByLabel(/last two groups/).fill(groups.slice(-2).join('-'));
  await page.getByRole('button', { name: 'I saved it' }).click();
}

async function addHostWithKey(page: Page, { host, keys }: SshSandbox): Promise<void> {
  const [key] = keys;
  if (!key) throw new Error('The server has no key');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+n' : 'Control+Shift+n');
  const form = page.getByRole('dialog', { name: 'New host' });
  await form.getByLabel('Name', { exact: true }).fill('test server');
  await form.getByLabel(/^Address/).fill(host.hostname);
  await form.getByLabel('Port').fill(String(host.port));
  await form.getByLabel('Username').fill(host.username);
  await form.getByText('SSH key', { exact: true }).click();
  await form.getByRole('button', { name: 'Add a key' }).click();
  const keyForm = page.getByRole('dialog', { name: 'Add a key' });
  await keyForm.getByLabel('Key name').fill('test key');
  await keyForm.getByLabel('Private key').fill(key.privateKey);
  await keyForm.getByLabel(/^Passphrase/).fill(key.passphrase ?? '');
  await keyForm.getByRole('button', { name: 'Add key' }).click();
  await form.getByRole('button', { name: 'Save' }).click();
  await form.waitFor({ state: 'detached' });
}

/** Saves a server and opens its first tab, checking the key it is asked to trust. */
export async function connect(page: Page, server: SshSandbox): Promise<void> {
  await addHostWithKey(page, server);
  await page.locator('.host', { hasText: 'test server' }).click();
  const question = page.getByRole('dialog', { name: 'New server' });
  expect(await question.locator('.fingerprint').textContent()).toBe(server.expectedFingerprint);
  await question.getByRole('button', { name: 'Trust and connect' }).click();
}

/** Goes from the top folder of the server down to a file, and opens it in the editor. */
export async function openInFiles(page: Page, path: string): Promise<void> {
  const files = page.getByRole('region', { name: 'test server' });
  await files.getByRole('list', { name: 'Path' }).getByRole('button', { name: '/', exact: true }).click();
  for (const step of path.split('/').filter(Boolean)) {
    // The folder for temporary files can be so long that a row further down is not drawn yet.
    await files.getByLabel('Filter test server').fill(step);
    await files.getByText(step, { exact: true }).dblclick();
  }
}
