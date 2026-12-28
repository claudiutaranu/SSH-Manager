const INDENT = '  ';
/** A text, a number or word, or one of the signs. Spaces between them are left out. */
const TOKENS = /"(?:[^"\\]|\\.)*"|[^\s"{}[\],:]+|[{}[\],:]/g;

/**
 * Spreads JSON over several lines without touching what is in it. Reading it into numbers and
 * writing them again would change 9007199254740993 into 9007199254740992. Any other text stays as it is.
 */
export function spreadJson(text: string): string {
  if (!/^\s*[[{]/.test(text)) return text;
  try {
    JSON.parse(text);
  } catch {
    return text;
  }
  const tokens = text.match(TOKENS) ?? [];
  let depth = 0;
  let result = '';
  for (const [index, token] of tokens.entries()) {
    const isEmpty = /[}\]]/.test(token) && /^[{[]$/.test(tokens[index - 1] ?? '');
    if (/^[}\]]$/.test(token)) {
      depth -= 1;
      if (!isEmpty) result += `\n${INDENT.repeat(depth)}`;
    }
    result += token === ':' ? ': ' : token;
    const next = tokens[index + 1] ?? '';
    const isOpening = /^[{[]$/.test(token);
    if (isOpening) depth += 1;
    if (token === ',' || (isOpening && !/^[}\]]$/.test(next))) result += `\n${INDENT.repeat(depth)}`;
  }
  return result;
}
