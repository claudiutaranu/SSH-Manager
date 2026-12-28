import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

const SOURCE = resolve(import.meta.dirname, '../../src');
const RENDERER = 'renderer/src';
const ALIASES: Readonly<Record<string, string>> = { '@shared': 'shared', '@main': 'main', '@renderer': RENDERER };
const IMPORT = /(?:from|import) '((?:\.|@shared\/|@main\/|@renderer\/)[^']+)'|import\('([^']+)'\)/g;

type Graph = ReadonlyMap<string, ReadonlySet<string>>;

function targetOf(file: string, path: string): string {
  const [first = '', ...others] = path.split('/');
  const alias = ALIASES[first];
  return alias === undefined ? posix.join(posix.dirname(file), path) : posix.join(alias, ...others);
}

/** Every file of the app and what it uses from the others, without endings such as ".ts". */
function readImports(): Graph {
  const files = readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
    .filter((path) => /\.tsx?$/.test(path) && !path.endsWith('.d.ts'))
    .map((path) => path.split(sep).join('/'));
  return new Map(
    files.map((file) => {
      const paths = [...readFileSync(join(SOURCE, file), 'utf8').matchAll(IMPORT)].map(
        ([, fixed, lazy]) => fixed ?? lazy ?? '',
      );
      const targets = paths.map((path) => targetOf(file, path).replace(/\.js$/, ''));
      return [file.replace(/\.tsx?$/, ''), new Set(targets)];
    }),
  );
}

/** The same between folders of one side. Files next to each other, and inside of a folder, do not count. */
function betweenFolders(imports: Graph, side: string): Graph {
  const folderOf = (file: string): string | null => {
    const path = relative(side, file).split(sep);
    return path[0] === '..' || path.length === 1 ? null : (path[0] ?? null);
  };
  const folders = new Map<string, Set<string>>();
  for (const [file, targets] of imports) {
    const from = folderOf(file);
    if (from === null) continue;
    const known = folders.get(from) ?? new Set();
    folders.set(from, known);
    for (const to of [...targets].map(folderOf)) if (to !== null && to !== from) known.add(to);
  }
  return folders;
}

/** The way around, such as "a → b → a", or null when there is none. */
function findCircle(graph: Graph): string | null {
  const finished = new Set<string>();
  const follow = (item: string, path: readonly string[]): string | null => {
    if (path.includes(item)) return [...path.slice(path.indexOf(item)), item].join(' → ');
    if (finished.has(item)) return null;
    for (const next of graph.get(item) ?? []) {
      const circle = follow(next, [...path, item]);
      if (circle !== null) return circle;
    }
    finished.add(item);
    return null;
  };
  for (const item of graph.keys()) {
    const circle = follow(item, []);
    if (circle !== null) return circle;
  }
  return null;
}

describe('the structure of the source', () => {
  const imports = readImports();
  const usesOf = (folder: string): string[] =>
    [...imports].flatMap(([file, targets]) => (file.startsWith(`${folder}/`) ? [...targets] : []));

  it('is read completely', () => {
    expect(imports.size).toBeGreaterThan(200);
    expect(usesOf('main')).toContain('shared/ipc-contract');
  });

  it('has no circles, neither between files nor between folders', () => {
    expect(findCircle(imports)).toBeNull();
    expect(findCircle(betweenFolders(imports, 'main'))).toBeNull();
    expect(findCircle(betweenFolders(imports, RENDERER))).toBeNull();
  });

  it('keeps both sides apart, so the page can never reach a secret by an import', () => {
    expect(usesOf('renderer').filter((path) => !/^(?:renderer|shared)\//.test(path))).toEqual([]);
    expect(usesOf('main').filter((path) => !/^(?:main|shared)\//.test(path))).toEqual([]);
    expect(usesOf('shared').filter((path) => !path.startsWith('shared/'))).toEqual([]);
  });

  it('keeps the shared parts of the interface free of any screen', () => {
    const shared = ['ui', 'helpers', 'api'];
    const uses = shared.flatMap((folder) => usesOf(`${RENDERER}/${folder}`));
    const allowed = new RegExp(`^(?:shared|${RENDERER}/(?:${shared.join('|')}))/`);
    expect(uses.filter((path) => !allowed.test(path))).toEqual([]);
  });
});
