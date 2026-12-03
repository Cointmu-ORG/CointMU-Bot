import { BlockStatus } from '../domain/block.js';
import type { BlocksRepo } from '../db/blocks-repo.js';
import type { Db } from '../db/database.js';
import type { Logger } from '../logger.js';

export const RETENTION_INTERVAL_MS = 3_600_000;

export interface RetentionDeps {
  readonly db: Db;
  readonly blocks: BlocksRepo;
  readonly retentionMs: number;
  /** Newest canonical blocks always kept (hashrate window, reorg resolution). */
  readonly keepRecentBlocks: number;
  readonly log: Logger;
  readonly now: () => number;
}

/**
 * Deletes data older than DATA_RETENTION_DAYS: orphaned blocks and blocks already on Discord,
 * RPC samples and ended announcements. Canonical blocks not yet on Discord are kept until
 * posted. The wallets table is kept so the first-block badge stays accurate. The Telegram-era
 * tables (messages, admins, pending_actions, incidents, kv) are no longer read or written.
 */
export class RetentionJob {
  private readonly purge;

  constructor(private readonly deps: RetentionDeps) {
    const { db } = deps;
    const deleteBlocks = db.prepare(
      `DELETE FROM blocks WHERE first_seen_at < @cutoff AND number < @minNumber
         AND (status = '${BlockStatus.ORPHANED}' OR discord_sent = 1)`,
    );
    const deleteSamples = db.prepare('DELETE FROM rpc_samples WHERE minute_start < @cutoff');
    // Any status: ended or withdrawn announcements are no longer in the feed nor editable.
    const deleteAnnouncements = db.prepare('DELETE FROM announcements WHERE end_at < @cutoff');
    this.purge = db.transaction((cutoff: number, minNumber: number) => ({
      blocks: deleteBlocks.run({ cutoff, minNumber }).changes,
      samples: deleteSamples.run({ cutoff }).changes,
      announcements: deleteAnnouncements.run({ cutoff }).changes,
    }));
  }

  tick(): Promise<void> {
    const tip = this.deps.blocks.getTip();
    if (!tip) return Promise.resolve();
    const deleted = this.purge(
      this.deps.now() - this.deps.retentionMs,
      tip.number - this.deps.keepRecentBlocks,
    );
    const total = Object.values(deleted).reduce((sum, count) => sum + count, 0);
    if (total > 0) this.deps.log.info('retention cleanup', deleted);
    return Promise.resolve();
  }
}
