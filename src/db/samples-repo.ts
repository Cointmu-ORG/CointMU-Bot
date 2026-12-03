import type { Db } from './database.js';

const MS_PER_MINUTE = 60_000;

export type PollOutcome =
  { readonly ok: true; readonly head: number } | { readonly ok: false; readonly error: string };

/**
 * Per-minute aggregates of every RPC poll (success/failure counts plus the last head and
 * error). One row per minute keeps a 1 s poll interval cheap to store. The last_peers and
 * last_syncing columns are no longer written.
 */
export class SamplesRepo {
  private readonly pollStmt;

  constructor(db: Db) {
    this.pollStmt = db.prepare(
      `INSERT INTO rpc_samples (minute_start, ok_count, fail_count, last_head, last_error,
         created_at, updated_at)
       VALUES (@minute, @ok, @fail, @head, @error, @now, @now)
       ON CONFLICT (minute_start) DO UPDATE SET
         ok_count = ok_count + excluded.ok_count,
         fail_count = fail_count + excluded.fail_count,
         last_head = COALESCE(excluded.last_head, last_head),
         last_error = COALESCE(excluded.last_error, last_error),
         updated_at = excluded.updated_at`,
    );
  }

  recordPoll(outcome: PollOutcome, now: number): void {
    this.pollStmt.run({
      minute: minuteStart(now),
      ok: outcome.ok ? 1 : 0,
      fail: outcome.ok ? 0 : 1,
      head: outcome.ok ? outcome.head : null,
      error: outcome.ok ? null : outcome.error,
      now,
    });
  }
}

function minuteStart(epochMs: number): number {
  return epochMs - (epochMs % MS_PER_MINUTE);
}
