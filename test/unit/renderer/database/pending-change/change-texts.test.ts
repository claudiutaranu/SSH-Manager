import { describe, expect, it } from 'vitest';

import {
  describeOutcome,
  describePending,
  formatCountdown,
  secondsUntil,
} from '@renderer/database/pending-change/change-texts.js';

describe('the texts of a change', () => {
  it('counts rows', () => {
    expect([1, 240, 1200].map((affectedRows) => describePending({ affectedRows, countsTwice: false }))).toEqual([
      '1 row changed, not saved yet',
      '240 rows changed, not saved yet',
      '1,200 rows changed, not saved yet',
    ]);
    expect(describePending({ affectedRows: 0, countsTwice: false })).toContain('No rows were changed');
    expect([0, 1, 240].map((count) => describeOutcome('kept', count))).toEqual([
      'Kept, but no rows were changed',
      '1 row saved',
      '240 rows saved',
    ]);
  });

  it('does not claim a number of rows that the server counted twice', () => {
    expect(describePending({ affectedRows: 2, countsTwice: true })).toContain('counts a replaced row twice');
    expect(describeOutcome('kept', null)).toBe('Saved');
  });

  it('counts down to zero and not below', () => {
    expect([secondsUntil(60_000, 0), secondsUntil(1000, 999), secondsUntil(1000, 1000), secondsUntil(0, 5000)]).toEqual(
      [60, 1, 0, 0],
    );
    expect([60, 42, 9, 0].map(formatCountdown)).toEqual(['1:00', '0:42', '0:09', '0:00']);
  });
});
