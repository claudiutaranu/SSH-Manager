const PLAIN_CURSOR_KEY = /^\u001b\[([ABCDHF])$/;

/**
 * Full-screen programs such as htop switch arrow keys to another code. Every terminal may be
 * running something else, so the same key is translated for each of them.
 */
export function toCursorMode(data: string, isApplicationMode: boolean): string {
  return isApplicationMode ? data.replace(PLAIN_CURSOR_KEY, '\u001bO$1') : data;
}
