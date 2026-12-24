import { describe, expect, it } from 'vitest';
import { percentile, timeKey } from './metrics.ts';

describe('timeKey', () => {
  it('keeps whole ms under 1 s, 10 ms steps to 10 s, then 100 ms, at most 60 s', () => {
    expect(timeKey(137.4)).toBe(137);
    expect(timeKey(999)).toBe(999);
    expect(timeKey(1234)).toBe(1230);
    expect(timeKey(12_345)).toBe(12_300);
    expect(timeKey(90_000)).toBe(60_000);
    expect(timeKey(-5)).toBe(0);
  });
});

describe('percentile', () => {
  it('is the real recorded time at that rank, not a bucket bound', () => {
    const times = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [String(i + 1), 1]));
    expect(percentile(times, 0.5)).toBe(50);
    expect(percentile(times, 0.95)).toBe(95);
    expect(percentile({ '37': 94, '1240': 6 }, 0.5)).toBe(37);
    expect(percentile({ '37': 94, '1240': 6 }, 0.95)).toBe(1240);
    expect(percentile({ '212': 1 }, 0.95)).toBe(212);
  });

  it('sorts by time, not by key text, and is null without data', () => {
    expect(percentile({ '1000': 1, '9': 1, '80': 1 }, 0.5)).toBe(80);
    expect(percentile({}, 0.95)).toBeNull();
    expect(percentile({ '10': 0 }, 0.95)).toBeNull();
  });
});
