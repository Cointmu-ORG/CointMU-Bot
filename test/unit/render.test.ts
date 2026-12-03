import { describe, expect, it } from 'vitest';
import { renderBadges, type CardBlock } from '../../src/render/card.js';

const HASH = `0x${'ab'.repeat(32)}`;
const PARENT = `0x${'cd'.repeat(32)}`;
const MIX = `0x${'ef'.repeat(32)}`;
const backticks = (value: string) => `\`${value}\``;

function block(overrides: Partial<CardBlock> = {}): CardBlock {
  return {
    number: 232_458,
    hash: HASH,
    parentHash: PARENT,
    miner: '0x3c9b08645c616ae3966252f276aa23825b3dcd85',
    nonce: '0x36d53405cdac8e8a',
    mixHash: MIX,
    difficulty: 1_169_998n,
    status: 'canonical',
    streak: 1,
    blockTimeS: 12,
    hashrateHps: 81_234,
    isFirstForWallet: false,
    ...overrides,
  };
}

describe('renderBadges', () => {
  it('adds badges for first block, streak milestones and fast/slow blocks', () => {
    const render = (b: CardBlock) => renderBadges(b, backticks);

    expect(render(block({ isFirstForWallet: true }))).toEqual(['🎉 Block pertama!']);
    expect(render(block({ streak: 20 }))).toEqual(['🔥 Streak: `x20`']);
    expect(render(block({ streak: 11 }))).toEqual([]);
    expect(render(block({ blockTimeS: 2 }))).toEqual(['🚀 Block time: `2 detik`']);
    expect(render(block({ blockTimeS: 75 }))).toEqual(['🐢 Block time: `75 detik`']);
    expect(render(block({ blockTimeS: 30 }))).toEqual([]);
  });
});
