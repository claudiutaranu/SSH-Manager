const HEX_PREVIEW_BYTES = 32;
const LETTERS_PER_BYTE = 2;

/** Whole bytes are for files. On the screen the first few are enough. */
export function toHexCell(hex: string, isWhole: boolean): string {
  const previewLength = HEX_PREVIEW_BYTES * LETTERS_PER_BYTE;
  if (isWhole || hex.length <= previewLength) return `0x${hex}`;
  // A plain slice would keep all the bytes in memory for as long as the first few are shown.
  const preview = Buffer.from(hex.slice(0, previewLength), 'latin1').toString('latin1');
  return `0x${preview}… (${hex.length / LETTERS_PER_BYTE} bytes)`;
}
