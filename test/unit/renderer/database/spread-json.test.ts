import { describe, expect, it } from 'vitest';

import { spreadJson } from '@renderer/database/spread-json.js';

describe('spreadJson', () => {
  it('spreads it over lines like the usual tools', () => {
    const value = { a: 'x: {"y", [1]}', 'b "c"': [1, { d: null }, []], e: {}, f: 'back\\slash"' };
    expect(spreadJson(JSON.stringify(value))).toBe(JSON.stringify(value, null, 2));
  });

  it('changes no number, also not one that would be rounded', () => {
    expect(spreadJson('{"id": 9007199254740993, "p": 1.10, "big": 1e400}')).toBe(
      '{\n  "id": 9007199254740993,\n  "p": 1.10,\n  "big": 1e400\n}',
    );
  });

  it('leaves anything else alone', () => {
    for (const text of ['plain', '{ not json', '[1, 2', '12']) expect(spreadJson(text)).toBe(text);
  });
});
