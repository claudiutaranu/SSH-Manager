/** The editor has one kind of line ending for the whole file, so saving would change the others. */
export function hasMixedLineEndings(text: string): boolean {
  const hasWindows = text.includes('\r\n');
  const hasUnix = /(?:^|[^\r])\n/.test(text);
  return (hasWindows && hasUnix) || /\r(?!\n)/.test(text);
}
