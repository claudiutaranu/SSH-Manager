import { describe, expect, it } from 'vitest';

import { toInitials } from '@shared/group-initials.js';

describe('toInitials', () => {
  it('uses one letter when no other group starts with it', () => {
    const labels = ['AER', 'Personal', 'verdon'];
    expect(labels.map((label) => toInitials(label, labels))).toEqual(['A', 'P', 'V']);
  });

  it('uses two letters for groups that start with the same one', () => {
    const labels = ['Personal', 'production', 'Personal Test', 'Verdon'];
    expect(labels.map((label) => toInitials(label, labels))).toEqual(['Pe', 'Pr', 'PT', 'V']);
  });

  it('keeps a symbol whole', () => {
    expect(toInitials('🚀 Launch', ['🚀 Launch'])).toBe('🚀');
  });
});
