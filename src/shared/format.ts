const BYTES_PER_STEP = 1024;
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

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
