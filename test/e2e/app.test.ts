import { mkdir, readdir, readFile, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { hasSshd, startSshd } from '@support/ssh-fixtures.js';
import { connect, createProfile, createVault, openInFiles, PASSWORD } from './launch-app.js';

describe('the app', () => {
  it('can be closed before it finished starting', async () => {
    const { app } = await (await createProfile()).launch();

    // An error window would keep it open.
    await expect(app.close()).resolves.toBeUndefined();
  });

  it('creates a vault, and opens it again after a restart only with the right password', async () => {
    const profile = await createProfile();
    const first = await profile.launch();
    await createVault(first.page);
    await first.page.getByRole('button', { name: 'Host', exact: true }).waitFor();
    await first.app.close();

    const { page, pageErrors } = await profile.launch();
    await page.getByLabel('Master password').fill('something else entirely');
    await page.keyboard.press('Enter');
    await page.getByText('Wrong password.').waitFor();
    await page.getByLabel('Master password').fill(PASSWORD);
    await page.keyboard.press('Enter');

    await page.getByRole('button', { name: 'Host', exact: true }).waitFor();
    expect(pageErrors).toEqual([]);
  });

  it('gives the page no way to the computer except the listed requests', async () => {
    const { page } = await (await createProfile()).launch();

    const reach = await page.evaluate<unknown>(`({
      hasNode: 'process' in globalThis || 'require' in globalThis,
      api: Object.keys(window.desktop).sort(),
    })`);
    const readFile = page.evaluate(`fetch('file:///etc/hosts').then((answer) => answer.text())`);
    await expect(readFile).rejects.toThrow('Failed to fetch');

    expect(reach).toEqual({ hasNode: false, api: ['request', 'subscribe', 'uploadDropped'] });
  });

  it.skipIf(!hasSshd)('connects, runs a command, edits a file, and keeps all of it through a lock', async () => {
    const server = await startSshd();
    const folder = join(server.directory, 'site');
    await mkdir(folder);
    await writeFile(join(folder, 'notes.txt'), 'first line\n');
    const { page, pageErrors } = await (await createProfile()).launch();
    await createVault(page);
    await connect(page, server);

    const terminal = page.locator('.xterm-helper-textarea').first();
    await terminal.waitFor({ state: 'attached' });
    const terminalText = page.locator('.xterm-rows').first();
    await terminal.focus();
    await page.keyboard.type(`cd ${folder} && echo "sum=$((40+2))" > made.txt && echo "done-$((1+1))"\n`);
    await terminalText.getByText('done-2').waitFor();
    expect(await readFile(join(folder, 'made.txt'), 'utf8')).toBe('sum=42\n');

    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await openInFiles(page, join(folder, 'notes.txt'));
    await page.locator('.monaco-editor .view-line', { hasText: 'first line' }).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' changed');
    await page.getByText('Not saved', { exact: true }).waitFor();

    await page.getByRole('button', { name: 'Lock' }).click();
    await page.getByLabel('Master password').fill(PASSWORD);
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByText('Saved', { exact: true }).waitFor();

    expect(await readFile(join(folder, 'notes.txt'), 'utf8')).toBe('first line changed\n');
    await page.getByRole('button', { name: 'Terminal', exact: true }).click();
    await terminalText.getByText('done-2').waitFor();
    expect(pageErrors).toEqual([]);
  });

  it('locks together with the computer, and stays a page of its own', async () => {
    const { app, page } = await (await createProfile()).launch();
    await createVault(page);
    await page.getByRole('button', { name: 'Host', exact: true }).waitFor();

    const settings: unknown = await app.evaluate(({ webContents }) => {
      const [contents] = webContents.getAllWebContents();
      if (!contents) throw new Error('There is no page');
      // Electron has it, but does not describe it.
      const read: unknown = Reflect.get(contents, 'getLastWebPreferences');
      if (typeof read !== 'function') throw new Error('Not known any more');
      const answer: unknown = Reflect.apply(read, contents, []);
      return answer;
    });
    expect(settings).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false });
    await expect(page.evaluate(`window.desktop.request('shell:run', null)`)).rejects.toThrow('Unknown channel');
    await app.evaluate(({ powerMonitor }) => powerMonitor.emit('lock-screen'));
    await page.getByLabel('Master password').waitFor();

    const address = page.url();
    await page.evaluate(`void (location.href = 'https://example.com/')`);
    await page.waitForTimeout(500);
    expect(page.url()).toBe(address);
  });

  it.skipIf(!hasSshd)('never writes over what a colleague saved, nor calls something saved that is not', async () => {
    const server = await startSshd();
    const path = join(server.directory, 'aa.txt');
    await writeFile(path, 'first line\n');
    const { page } = await (await createProfile()).launch();
    await createVault(page);
    await connect(page, server);
    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await openInFiles(page, path);
    const line = page.locator('.monaco-editor .view-line', { hasText: 'first line' });
    await line.click();
    await page.keyboard.type('mine ');
    await page.getByText('Not saved', { exact: true }).waitFor();

    await writeFile(path, 'from a colleague\n');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByText('The file was changed on the server after you opened it.').waitFor();
    expect(await readFile(path, 'utf8')).toBe('from a colleague\n');
    await page.getByRole('button', { name: 'Overwrite with mine' }).click();
    await page.getByText('Saved', { exact: true }).waitFor();
    expect(await readFile(path, 'utf8')).toContain('mine ');

    await line.click();
    await page.keyboard.type('a');
    // Typed in the same moment as saving, so before the answer of the server.
    await page.evaluate(`document.querySelector('.file-editor footer button').click()`);
    await page.keyboard.type('b');
    await page.waitForTimeout(700);
    expect(await page.getByText('Not saved', { exact: true }).count()).toBe(1);
    // The app would ask before closing.
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByText('Saved', { exact: true }).waitFor();
  });

  it.skipIf(!hasSshd)('leaves nothing half copied behind when it quits', async () => {
    const server = await startSshd();
    const folder = join(server.directory, 'site');
    await mkdir(folder);
    await writeFile(join(folder, 'kept'), 'kept');
    const big = join(server.directory, 'big');
    await writeFile(big, '');
    await truncate(big, 4 * 1024 ** 3);
    const { app, page } = await (await createProfile()).launch();
    await createVault(page);
    await connect(page, server);
    await page.locator('.xterm-helper-textarea').first().waitFor({ state: 'attached' });

    await page.evaluate(`(async () => {
      const { value } = await window.desktop.request('inventory:read', null);
      const { value: opened } = await window.desktop.request('session:connect', { hostId: value.hosts[0].id });
      void window.desktop.request('files:send', {
        sessionId: opened.sessionId,
        localPaths: ['${big}'],
        directory: '${folder}',
      });
    })()`);
    await expect.poll(() => readdir(folder), { timeout: 10_000 }).toHaveLength(2);
    await app.close();

    expect(await readdir(folder)).toEqual(['kept']);
  });
});
