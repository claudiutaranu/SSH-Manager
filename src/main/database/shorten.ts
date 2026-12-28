/** Keeps the start of a long text and says how long the whole was. */
export function shorten(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  // A plain slice would keep the whole text in memory for as long as its start is shown.
  const start = Buffer.from(text.slice(0, maxLength), 'utf16le').toString('utf16le');
  return `${start}… (${text.length} characters)`;
}
