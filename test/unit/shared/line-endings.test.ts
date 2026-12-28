import { describe, expect, it } from 'vitest';

import { hasMixedLineEndings } from '@shared/line-endings.js';

describe('hasMixedLineEndings', () => {
  it('notices only files that saving would change', () => {
    for (const text of ['', 'one', 'a\nb\n', '\n\n', 'a\r\nb\r\n']) expect(hasMixedLineEndings(text), text).toBe(false);
    for (const text of ['a\r\nb\n', '\na\r\n', 'a\rb\n', 'a\r']) expect(hasMixedLineEndings(text), text).toBe(true);
  });
});
