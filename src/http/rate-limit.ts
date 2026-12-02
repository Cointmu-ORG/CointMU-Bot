/** Fixed-window counter per key (client IP), kept in memory. */
export class WindowRateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();
  private lastPruneAt = 0;

  constructor(
    private readonly maxPerWindow: number,
    private readonly windowMs: number,
  ) {}

  /** Counts one hit; false when `key` already used its quota in the current window. */
  tryHit(key: string, now: number): boolean {
    const window = this.windows.get(key);
    if (!window || now - window.start >= this.windowMs) {
      this.prune(now);
      this.windows.set(key, { start: now, count: 1 });
      return true;
    }
    if (window.count >= this.maxPerWindow) return false;
    window.count++;
    return true;
  }

  /** Drops finished windows (at most once per window) so the map cannot grow without bound. */
  private prune(now: number): void {
    if (now - this.lastPruneAt < this.windowMs) return;
    this.lastPruneAt = now;
    for (const [key, window] of this.windows) {
      if (now - window.start >= this.windowMs) this.windows.delete(key);
    }
  }
}
