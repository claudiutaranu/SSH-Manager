/** Stored in the vault, so names can be added here but never removed or renamed. */
export const HOST_ICONS = [
  'server',
  'database',
  'web',
  'shop',
  'mail',
  'storage',
  'container',
  'code',
  'cloud',
  'network',
] as const;

export type HostIcon = (typeof HOST_ICONS)[number];

export const DEFAULT_HOST_ICON: HostIcon = 'server';
