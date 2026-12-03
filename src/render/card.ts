import type { StoredBlock } from '../domain/block.js';

const FAST_BLOCK_SECONDS = 3;
const SLOW_BLOCK_SECONDS = 60;
const STREAK_MILESTONE = 10;

export interface RenderSettings {
  readonly confirmations: number;
  readonly hashrateWindow: number;
}

export type CardBlock = Pick<
  StoredBlock,
  | 'number'
  | 'hash'
  | 'parentHash'
  | 'miner'
  | 'nonce'
  | 'mixHash'
  | 'difficulty'
  | 'status'
  | 'streak'
  | 'blockTimeS'
  | 'hashrateHps'
  | 'isFirstForWallet'
>;

/** Bonus lines for a block card; `format` marks up values (Discord backticks). */
export function renderBadges(block: CardBlock, format: (value: string) => string): string[] {
  const badges: string[] = [];
  if (block.isFirstForWallet) badges.push('🎉 Block pertama!');
  if (block.streak >= STREAK_MILESTONE && block.streak % STREAK_MILESTONE === 0) {
    badges.push(`🔥 Streak: ${format(`x${block.streak}`)}`);
  }
  if (block.blockTimeS !== null && block.blockTimeS < FAST_BLOCK_SECONDS) {
    badges.push(`🚀 Block time: ${format(`${block.blockTimeS} detik`)}`);
  }
  if (block.blockTimeS !== null && block.blockTimeS > SLOW_BLOCK_SECONDS) {
    badges.push(`🐢 Block time: ${format(`${block.blockTimeS} detik`)}`);
  }
  return badges;
}
