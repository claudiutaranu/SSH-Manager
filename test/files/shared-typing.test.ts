import { describe, expect, it } from 'vitest';

import { toCursorMode } from '@shared/shared-typing.js';

describe('toCursorMode', () => {
  it('changes arrow keys only for programs that ask for it', () => {
    expect(toCursorMode('\u001b[A', true)).toBe('\u001bOA');
    expect(toCursorMode('\u001b[A', false)).toBe('\u001b[A');
  });

  it('leaves text and other keys alone', () => {
    for (const data of ['a', '\u0003', '\r', '\u001b[5~', '\u001b[1;5C']) expect(toCursorMode(data, true)).toBe(data);
  });
});
