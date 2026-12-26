const LONG_INITIALS = 2;
const SEGMENTER = new Intl.Segmenter('en', { granularity: 'grapheme' });

/** Counts letters as people see them, so an emoji is never cut in half. */
function firstLetters(text: string, count: number): string {
  const letters = Array.from(SEGMENTER.segment(text.trim()), ({ segment }) => segment);
  return letters.slice(0, count).join('');
}

function firstLetter(text: string): string {
  return firstLetters(text, 1).toUpperCase();
}

/** "Verdon" gives V. When another group starts with the same letter, both get two: "Personal" Pe, "Production" Pr. */
export function toInitials(label: string, allLabels: readonly string[]): string {
  const isShared = allLabels.filter((other) => firstLetter(other) === firstLetter(label)).length > 1;
  if (!isShared) return firstLetter(label);
  const [firstWord = '', secondWord = ''] = label.trim().split(/\s+/);
  if (secondWord !== '') return firstLetter(firstWord) + firstLetter(secondWord);
  const letters = firstLetters(firstWord, LONG_INITIALS);
  return firstLetter(letters) + letters.slice(firstLetters(letters, 1).length).toLowerCase();
}
