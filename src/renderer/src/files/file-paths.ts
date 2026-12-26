const BYTES_PER_STEP = 1024;
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;
/** The start of a full path: "/", or a drive such as "C:/" on Windows. */
const ROOT = /^(?:[A-Za-z]:)?\//;

export type Breadcrumb = { label: string; path: string };

export function joinPath(directory: string, name: string): string {
  return directory.endsWith('/') ? `${directory}${name}` : `${directory}/${name}`;
}

export function toBreadcrumbs(path: string): Breadcrumb[] {
  const root = ROOT.exec(path)?.[0] ?? '/';
  const names = path.slice(root.length).split('/').filter(Boolean);
  return [
    { label: root, path: root },
    ...names.map((label, index) => ({ label, path: root + names.slice(0, index + 1).join('/') })),
  ];
}

/** Null at the top, which has no parent. */
export function parentOf(path: string): string | null {
  return toBreadcrumbs(path).at(-2)?.path ?? null;
}

export function formatSize(bytes: number): string {
  let value = bytes;
  let unitIndex = 0;
  while (value >= BYTES_PER_STEP && unitIndex < UNITS.length - 1) {
    value /= BYTES_PER_STEP;
    unitIndex += 1;
  }
  return `${value.toLocaleString('en-GB', { maximumFractionDigits: 1 })} ${UNITS[unitIndex] ?? ''}`;
}

export function formatDate(time: number): string {
  return new Date(time).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
}
