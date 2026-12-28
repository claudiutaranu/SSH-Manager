/** Small choices about how things look, kept on this computer. Nothing secret belongs here. */
export function readSaved(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    // Without storage the choice lasts until the app closes.
    return null;
  }
}

export function saveSetting(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // The same: it still works for now.
  }
}
