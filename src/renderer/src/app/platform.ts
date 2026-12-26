export const isMac = navigator.userAgent.includes('Mac');

/** Ctrl alone belongs to the shell: Ctrl+K, for example, deletes to the end of the line. */
export function isShortcut(event: KeyboardEvent, key: string): boolean {
  const hasModifiers = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && event.shiftKey;
  return hasModifiers && event.key.toLowerCase() === key;
}

export function shortcutLabel(key: string): string {
  return isMac ? `⌘${key}` : `Ctrl+Shift+${key}`;
}
