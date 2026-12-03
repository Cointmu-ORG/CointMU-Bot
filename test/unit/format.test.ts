import { describe, expect, it } from 'vitest';
import { formatHashrate, formatThousands } from '../../src/render/format.js';

describe('formatThousands', () => {
  it('uses dots as thousand separators', () => {
    expect(formatThousands(1_169_998n)).toBe('1.169.998');
    expect(formatThousands(999)).toBe('999');
    expect(formatThousands(1000)).toBe('1.000');
  });
});

describe('formatHashrate', () => {
  it('picks the unit automatically', () => {
    expect(formatHashrate(999)).toBe('999 H/s');
    expect(formatHashrate(81_234)).toBe('81,23 kH/s');
    expect(formatHashrate(1_500_000)).toBe('1,50 MH/s');
  });

  it('handles zero', () => {
    expect(formatHashrate(0)).toBe('0 H/s');
  });
});
