import { describe, expect, it } from 'vitest';
import { isCollectorHealthy } from '../../src/health/conditions.js';
import type { HealthSnapshot } from '../../src/health/state.js';

const NOW = 1_000_000;
const thresholds = { rpcFailThreshold: 3, stallMs: 300_000 };
const healthy: HealthSnapshot = {
  consecutiveFailures: 0,
  lastError: null,
  lastHead: 100,
  lastHeadChangeAt: NOW - 10_000,
  lastPollOkAt: NOW - 1_000,
};

describe('isCollectorHealthy (heartbeat gate)', () => {
  it('is healthy with a recent poll and a moving head', () => {
    expect(isCollectorHealthy(healthy, thresholds, NOW)).toBe(true);
  });

  it('is unhealthy before the first successful poll or when the last one is over 60 s old', () => {
    expect(isCollectorHealthy({ ...healthy, lastPollOkAt: null }, thresholds, NOW)).toBe(false);
    expect(isCollectorHealthy({ ...healthy, lastPollOkAt: NOW - 60_001 }, thresholds, NOW)).toBe(
      false,
    );
  });

  it('is unhealthy from rpcFailThreshold consecutive failures on', () => {
    expect(isCollectorHealthy({ ...healthy, consecutiveFailures: 2 }, thresholds, NOW)).toBe(true);
    expect(isCollectorHealthy({ ...healthy, consecutiveFailures: 3 }, thresholds, NOW)).toBe(false);
  });

  it('is unhealthy once the head has not moved for stallMs, unless stall detection is off', () => {
    const stalled = { ...healthy, lastHeadChangeAt: NOW - 300_000 };
    expect(isCollectorHealthy(stalled, thresholds, NOW)).toBe(false);
    expect(isCollectorHealthy(stalled, { ...thresholds, stallMs: 0 }, NOW)).toBe(true);
  });
});
