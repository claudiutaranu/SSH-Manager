import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { findPageFile, PAGE_URL, servePage } from '@main/app/page-protocol.js';

type Serve = (request: { url: string }) => Promise<Response>;
const served = vi.hoisted((): { answer: Serve | null } => ({ answer: null }));
vi.mock('electron', () => ({
  protocol: {
    handle: (_scheme: string, answer: Serve) => {
      served.answer = answer;
    },
  },
}));

const FOLDER = resolve('/app/out/renderer');

describe('findPageFile', () => {
  it('finds the files of the page', () => {
    expect(findPageFile(FOLDER, PAGE_URL)).toBe(join(FOLDER, 'index.html'));
    expect(findPageFile(FOLDER, 'app://ssh-manager/assets/owl%20big.webp')).toBe(join(FOLDER, 'assets/owl big.webp'));
  });

  it.each([
    'app://ssh-manager/..%2f..%2f..%2fetc/passwd',
    'app://ssh-manager/a%00.html',
    'app://ssh-manager/%zz',
    'not an address',
  ])('finds nothing outside of its folder: %s', (url) => {
    expect(findPageFile(FOLDER, url)).toBeNull();
  });
});

describe('servePage', () => {
  it('answers with files of the page and their type, and with nothing else', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'page-'));
    onTestFinished(() => rm(parent, { recursive: true, force: true }));
    const folder = join(parent, 'page');
    await writeFile(join(parent, 'secret.txt'), 'secret');
    await mkdir(folder);
    await writeFile(join(folder, 'index.html'), '<h1>Hello</h1>');
    servePage(folder);
    const ask = async (url: string): Promise<Response | undefined> => served.answer?.({ url });

    const page = await ask(PAGE_URL);
    expect(await page?.text()).toBe('<h1>Hello</h1>');
    expect(page?.headers.get('content-type')).toBe('text/html; charset=utf-8');
    for (const url of ['app://ssh-manager/missing.js', 'app://ssh-manager/..%2fsecret.txt', 'app://ssh-manager/']) {
      expect((await ask(url))?.status, url).toBe(404);
    }
  });
});
