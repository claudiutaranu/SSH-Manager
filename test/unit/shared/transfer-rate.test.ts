import { describe, expect, it } from 'vitest';

import { addSample, formatDuration, measureRate, type TransferSample } from '@shared/transfer-rate.js';

const collect = (samples: TransferSample[]): TransferSample[] => samples.reduce(addSample, new Array<TransferSample>());

describe('transfer rate', () => {
  it('measures the speed and the time left', () => {
    const samples = collect([
      { at: 0, transferred: 0 },
      { at: 1000, transferred: 2000 },
      { at: 2000, transferred: 4000 },
    ]);

    expect(measureRate(samples, 10_000)).toEqual({ bytesPerSecond: 2000, secondsLeft: 3 });
  });

  it('follows the last seconds, not the whole transfer', () => {
    const samples = collect([
      { at: 0, transferred: 0 },
      { at: 10_000, transferred: 1_000_000 },
      { at: 12_000, transferred: 1_000_200 },
    ]);

    expect(measureRate(samples, 1_000_400)?.bytesPerSecond).toBe(100);
  });

  it('starts again with the next file, and waits before the first number', () => {
    const samples = collect([
      { at: 0, transferred: 0 },
      { at: 1000, transferred: 5000 },
      { at: 1100, transferred: 100 },
      { at: 1200, transferred: 200 },
    ]);

    expect(samples).toHaveLength(2);
    expect(measureRate(samples, 5000)).toBeNull();
  });

  it('writes durations people can read', () => {
    expect([45, 125, 4200].map(formatDuration)).toEqual(['45 s', '2 min 5 s', '1 h 10 min']);
  });
});
