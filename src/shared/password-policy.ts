export const MIN_PASSWORD_LENGTH = 12;

/** Counts characters, not code units, after unifying different ways of typing the same letter. */
export function isPasswordLongEnough(password: string): boolean {
  return Array.from(password.normalize('NFKC')).length >= MIN_PASSWORD_LENGTH;
}
