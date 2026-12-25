import { describe, expect, it } from 'vitest';
import { createPauseDetector, PAUSE_MS } from './voicePause.ts';

const STEP = 100;
/** When the detector first says "finished", in ms, for a run of [level, how long] parts; null if never. */
function finishedAt(...parts: [level: number, ms: number][]): number | null {
  const isFinished = createPauseDetector();
  let now = 0;
  for (const [level, ms] of parts) {
    for (const end = now + ms; now < end; now += STEP) if (isFinished(level, now)) return now;
  }
  return null;
}

describe('createPauseDetector', () => {
  it('finishes after a long pause that follows speech', () => {
    expect(finishedAt([0.001, 500], [0.1, 2000], [0.001, 5000])).toBe(2400 + PAUSE_MS);
  });
  it('waits while the reader has not spoken yet', () => {
    expect(finishedAt([0.001, 20_000])).toBeNull();
  });
  it('keeps going through a short pause', () => {
    expect(finishedAt([0.001, 500], [0.1, 1000], [0.001, 1200], [0.1, 1000], [0.001, 1000])).toBeNull();
  });
  it('ignores a tap', () => {
    expect(finishedAt([0.001, 500], [0.4, 100], [0.001, 10_000])).toBeNull();
  });
  it('works over steady background noise', () => {
    expect(finishedAt([0, 200], [0.02, 300], [0.12, 2000], [0.02, 5000])).toBe(2400 + PAUSE_MS);
  });
});
