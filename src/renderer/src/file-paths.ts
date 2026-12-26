const BYTES_PER_STEP = 1024;
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

export type Breadcrumb = { label: string; path: string };

export function joinPath(directory: string, name: string): string {
  return directory.endsWith('/') ? `${directory}${name}` : `${directory}/${name}`;
}

export function toBreadcrumbs(path: string): Breadcrumb[] {
  const names = path.split('/').filter(Boolean);
  return [{ label: '/', path: '/' }, ...names.map((label, index) => ({ label, path: `/${names.slice(0, index + 1).join('/')}` }))];
}

export function formatSize(bytes: number): string {
  let value = bytes;
  let unitIndex = 0;
  while (value >= BYTES_PER_STEP && unitIndex < UNITS.length - 1) {
    value /= BYTES_PER_STEP;
    unitIndex += 1;
  }
  return `${value.toLocaleString('ro', { maximumFractionDigits: 1 })} ${UNITS[unitIndex] ?? ''}`;
}
