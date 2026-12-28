import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';

import { protocol } from 'electron';

const SCHEME = 'app';
export const PAGE_URL = `${SCHEME}://ssh-manager/index.html`;

const TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.ttf': 'font/ttf',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};

/** The file inside the folder of the page, or null for anything outside of it. */
export function findPageFile(folder: string, url: string): string | null {
  let path: string;
  try {
    path = normalize(join(folder, decodeURIComponent(new URL(url).pathname)));
  } catch {
    return null;
  }
  return path.startsWith(folder + sep) && !path.includes('\0') ? path : null;
}

/** Has to run before Electron is ready. */
export function reservePageScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/**
 * Gives the page an address of its own, where only its own files exist. As a "file:" page it could
 * load any other file of this computer too.
 */
export function servePage(folder: string): void {
  protocol.handle(SCHEME, async ({ url }) => {
    const path = findPageFile(folder, url);
    if (path === null) return new Response(null, { status: 404 });
    try {
      const type = TYPES[extname(path)] ?? 'application/octet-stream';
      return new Response(await readFile(path), { headers: { 'content-type': type } });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
