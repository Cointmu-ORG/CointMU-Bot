import { describe, expect, it } from 'vitest';
import { BlocksRepo } from '../../src/db/blocks-repo.js';
import { ChainWriter } from '../../src/db/chain-writer.js';
import { openDatabase } from '../../src/db/database.js';
import type { ChainBlock } from '../../src/domain/block.js';

const chainBlock = (number: number): ChainBlock => ({
  number,
  hash: `0x${number.toString(16).padStart(64, '0')}`,
  parentHash: `0x${(number - 1).toString(16).padStart(64, '0')}`,
  miner: '0xminer',
  timestamp: number * 12,
  difficulty: 1000n,
  nonce: '0x1',
  mixHash: '0x2',
  txCount: 0,
});

describe('ChainWriter', () => {
  it('stores new blocks as pending for Discord and done for the old Telegram flag', () => {
    const db = openDatabase(':memory:');
    const writer = new ChainWriter(db, new BlocksRepo(db), 2);
    writer.appendBlocks([0, 1].map(chainBlock), { now: 0, isSeed: true });
    writer.appendBlocks([2].map(chainBlock), { now: 0, isSeed: false });

    const rows = db
      .prepare<[], { number: number; sent: number; discord_sent: number }>(
        'SELECT number, sent, discord_sent FROM blocks ORDER BY number',
      )
      .all();

    // sent = 1 everywhere: a rollback to the Telegram build must not announce these blocks.
    expect(rows).toEqual([
      { number: 0, sent: 1, discord_sent: 1 },
      { number: 1, sent: 1, discord_sent: 1 },
      { number: 2, sent: 1, discord_sent: 0 },
    ]);
    db.close();
  });
});
