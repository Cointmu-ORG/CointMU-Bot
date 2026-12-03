import type { HealthSnapshot } from './state.js';

/** A collector counts as healthy only if its last successful poll is at most this old. */
const MAX_HEALTHY_POLL_AGE_MS = 60_000;

export interface HealthThresholds {
  readonly rpcFailThreshold: number;
  /** 0 disables stall detection. */
  readonly stallMs: number;
}

/**
 * Whether the heartbeat may be pinged: a recent successful poll, fewer than rpcFailThreshold
 * consecutive failures, and a head that moved within stallMs.
 */
export function isCollectorHealthy(
  snapshot: HealthSnapshot,
  thresholds: HealthThresholds,
  now: number,
): boolean {
  if (snapshot.lastPollOkAt === null || now - snapshot.lastPollOkAt > MAX_HEALTHY_POLL_AGE_MS) {
    return false;
  }
  if (snapshot.consecutiveFailures >= thresholds.rpcFailThreshold) return false;
  return thresholds.stallMs === 0 || now - snapshot.lastHeadChangeAt < thresholds.stallMs;
}
