import { describe, expect, it } from 'vitest';
import { computeHashrate } from '../../src/stats/hashrate.js';

const sample = (timestamp: number, difficulty: bigint) => ({ timestamp, difficulty });

describe('computeHashrate', () => {
  it('divides the window difficulty by the time span to the block before the window', () => {
    // Window of 2 blocks (b1, b2) measured from b0: (2000 + 4000) / (130 - 100).
    const blocks = [sample(100, 999n), sample(110, 2000n), sample(130, 4000n)];

    expect(computeHashrate(blocks)).toBe(200);
  });

  it('returns null for a zero time span instead of dividing by zero', () => {
    expect(computeHashrate([sample(100, 1n), sample(100, 5n)])).toBeNull();
  });

  it('returns null with fewer than two blocks', () => {
    expect(computeHashrate([sample(100, 1n)])).toBeNull();
    expect(computeHashrate([])).toBeNull();
  });
});
