import { BlockStatus, type ChainBlock } from '../domain/block.js';
import { computeHashrate } from '../stats/hashrate.js';
import type { BlocksRepo } from './blocks-repo.js';
import type { Db } from './database.js';

export interface WriteOptions {
  readonly now: number;
  /**
   * Seed blocks (the initial backfill on an empty DB) are stored as already posted and never
   * earn the first-block badge: they only feed stats and the wallet table.
   */
  readonly isSeed: boolean;
}

/** All writes that change which blocks are canonical. Each public call is one transaction. */
export class ChainWriter {
  private readonly upsertBlockStmt;
  private readonly insertWalletStmt;
  private readonly orphanAboveStmt;

  /**
   * `sent` is the old Telegram flag. It is always 1, so a rollback to the Telegram build does
   * not announce every block stored since this one went live.
   */
  constructor(
    private readonly db: Db,
    private readonly blocks: BlocksRepo,
    private readonly hashrateWindow: number,
  ) {
    this.upsertBlockStmt = db.prepare(
      `INSERT INTO blocks (hash, number, parent_hash, miner, timestamp, difficulty, nonce, mix_hash,
         tx_count, first_seen_at, status, sent, discord_sent, streak, block_time_s, hashrate_hps,
         is_first_for_wallet, created_at, updated_at)
       VALUES (@hash, @number, @parentHash, @miner, @timestamp, @difficulty, @nonce, @mixHash,
         @txCount, @now, '${BlockStatus.CANONICAL}', 1, @discordSent, @streak, @blockTimeS,
         @hashrateHps, @isFirstForWallet, @now, @now)
       ON CONFLICT (hash) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`,
    );
    this.insertWalletStmt = db.prepare(
      `INSERT OR IGNORE INTO wallets (address, first_block, first_seen_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    this.orphanAboveStmt = db.prepare(
      `UPDATE blocks SET status = '${BlockStatus.ORPHANED}', updated_at = ?
       WHERE status = '${BlockStatus.CANONICAL}' AND number > ?`,
    );
  }

  /** Appends blocks (ascending, each extending the current canonical tip). */
  appendBlocks(blocks: readonly ChainBlock[], options: WriteOptions): void {
    this.db.transaction(() => {
      for (const block of blocks) this.insertOne(block, options);
    })();
  }

  /**
   * Marks every canonical block above `forkNumber` as orphaned, then appends `newChain`
   * (ascending, starting at forkNumber + 1). Returns how many blocks were orphaned.
   */
  applyReorg(forkNumber: number, newChain: readonly ChainBlock[], now: number): number {
    return this.db.transaction(() => {
      const orphaned = this.orphanAboveStmt.run(now, forkNumber).changes;
      for (const block of newChain) this.insertOne(block, { now, isSeed: false });
      return orphaned;
    })();
  }

  private insertOne(block: ChainBlock, { now, isSeed }: WriteOptions): void {
    const parent = this.blocks.getCanonical(block.number - 1);
    const window = this.blocks.listCanonicalRange(
      block.number - this.hashrateWindow,
      block.number - 1,
    );
    const isNewWallet =
      this.insertWalletStmt.run(block.miner, block.number, now, now, now).changes === 1;
    this.upsertBlockStmt.run({
      hash: block.hash,
      number: block.number,
      parentHash: block.parentHash,
      miner: block.miner,
      timestamp: block.timestamp,
      difficulty: block.difficulty.toString(),
      nonce: block.nonce,
      mixHash: block.mixHash,
      txCount: block.txCount,
      now,
      discordSent: isSeed ? 1 : 0,
      streak: parent?.miner === block.miner ? parent.streak + 1 : 1,
      blockTimeS: parent ? block.timestamp - parent.timestamp : null,
      hashrateHps: computeHashrate([...window, block]),
      isFirstForWallet: isNewWallet && !isSeed ? 1 : 0,
    });
  }
}
