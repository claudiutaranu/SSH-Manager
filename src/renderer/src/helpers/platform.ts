export const isMac = navigator.userAgent.includes('Mac');

type Modifiers = Pick<KeyboardEvent, 'metaKey' | 'ctrlKey'>;

/** The key that turns a letter or a click into a command: ⌘ on a Mac, Ctrl elsewhere. */
export function hasCommandKey({ metaKey, ctrlKey }: Modifiers): boolean {
  return isMac ? metaKey : ctrlKey;
}

/** Ctrl alone belongs to the shell: Ctrl+K, for example, deletes to the end of the line. */
export function isShortcut(event: KeyboardEvent, key: string): boolean {
  const hasModifiers = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && event.shiftKey;
  return hasModifiers && event.key.toLowerCase() === key;
}

export function shortcutLabel(key: string): string {
  return isMac ? `⌘${key}` : `Ctrl+Shift+${key}`;
}
