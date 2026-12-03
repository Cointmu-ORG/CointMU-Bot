import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../../src/app.js';
import { DISCORD_BACKLOG_MAX_BLOCKS } from '../../src/sender/discord-sender.js';
import { Harness } from '../support/harness.js';
import { DISCORD_TEST_TOKEN } from '../support/mock-discord.js';

/** testConfig uses CONFIRMATIONS=6: a block is final once 5 more are mined on top. */
const BLOCKS_ON_TOP_FOR_FINAL = 5;
/** MockChain(101): the seed stores 0..100, so the first announced block is 101. */
const FIRST_NEW_BLOCK = 101;
const BACKOFF_BASE_MS = 10_000;

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** Mines `count` blocks that will be final, plus the blocks on top that make them final. */
function mineFinal(h: Harness, count: number): void {
  for (let i = 0; i < count + BLOCKS_ON_TOP_FOR_FINAL; i += 1) h.chain.mine();
}

async function seed(app: App): Promise<void> {
  await app.components.collector.tick();
}

async function tickDiscord(app: App): Promise<void> {
  await app.components.discordSender.tick();
}

/** The "🔗 Hash" field of every accepted block embed, without the backticks. */
function postedHashes(h: Harness): string[] {
  return h.discord
    .accepted()
    .flatMap((post) => post.embeds)
    .flatMap((embed) => embed.fields?.filter((field) => field.name === '🔗 Hash') ?? [])
    .map((field) => field.value.replaceAll('`', ''));
}

describe('Discord #block-update (mock RPC + mock Discord)', () => {
  let h: Harness;

  beforeEach(async () => {
    h = new Harness();
    await h.start();
  });

  afterEach(async () => {
    expect(h.chain.forbiddenCalls()).toEqual([]);
    await h.close();
  });

  it('posts only final blocks, at most 10 embeds per message, with no mentions', async () => {
    const app = h.createApp();
    await seed(app);
    mineFinal(h, 12);
    await app.components.collector.tick();

    await tickDiscord(app);

    const posts = h.discord.accepted();
    expect(posts.map((post) => post.embeds.length)).toEqual([10, 2]);
    expect(h.discord.postedBlocks()).toEqual(range(FIRST_NEW_BLOCK, FIRST_NEW_BLOCK + 11));
    for (const post of posts) {
      expect(post.allowed_mentions).toEqual({ parse: [] });
      expect(post.content).toBeUndefined();
    }
    const fields = posts[0]?.embeds[0]?.fields?.map((f) => f.name);
    expect(fields).toEqual([
      '⛏️ Block',
      '✅ Status',
      '💪 Difficulty',
      '👛 Wallet',
      '🔗 Hash',
      '⬅️ Prev block',
      '🎲 Nonce',
      '⚡ Hashrate',
      '🧬 MixHash',
    ]);
  });

  it('waits retry_after on HTTP 429 and then posts every block exactly once', async () => {
    const app = h.createApp();
    await seed(app);
    mineFinal(h, 3);
    await app.components.collector.tick();
    h.discord.failNext(429, { message: 'You are being rate limited.', retry_after: 1.5 });

    await tickDiscord(app);
    h.clock += 1_000;
    await tickDiscord(app);
    const attemptsWhilePaused = h.discord.posts.length;
    h.clock += 500;
    await tickDiscord(app);

    expect(attemptsWhilePaused).toBe(1);
    expect(h.discord.posts.map((post) => post.isAccepted)).toEqual([false, true]);
    expect(h.discord.postedBlocks()).toEqual(range(FIRST_NEW_BLOCK, FIRST_NEW_BLOCK + 2));
  });

  it('backs off while Discord is down, then catches up without duplicates', async () => {
    const app = h.createApp();
    await seed(app);
    h.discord.isDown = true;
    mineFinal(h, 4);
    await app.components.collector.tick();

    await tickDiscord(app);
    h.clock += BACKOFF_BASE_MS / 2;
    await tickDiscord(app);

    expect(h.discord.posts).toHaveLength(1);
    expect(h.discord.accepted()).toEqual([]);

    h.discord.isDown = false;
    h.clock += BACKOFF_BASE_MS / 2;
    await tickDiscord(app);
    await tickDiscord(app);

    expect(h.discord.postedBlocks()).toEqual(range(FIRST_NEW_BLOCK, FIRST_NEW_BLOCK + 3));
    expect(h.logs.some((entry) => entry.message === 'discord recovered')).toBe(true);
    expect(h.logText()).not.toContain(DISCORD_TEST_TOKEN);
  });

  it('resumes after a restart without posting a block twice or skipping one', async () => {
    const first = h.createApp();
    await seed(first);
    mineFinal(h, 3);
    await first.components.collector.tick();
    await tickDiscord(first);
    h.chain.mine();
    h.chain.mine();
    await first.components.collector.tick();
    h.discord.failNext(429, { message: 'You are being rate limited.', retry_after: 30 });
    await tickDiscord(first);
    await h.stopApp(first);

    h.chain.mine();
    const second = h.createApp();
    await second.components.collector.tick();
    await tickDiscord(second);

    // 101..103 went out before the restart; 104..105 hit a 429. Head 111 now: up to 106 final.
    expect(h.discord.postedBlocks()).toEqual(range(FIRST_NEW_BLOCK, 106));
  });

  it('collapses a backlog over the cap into one summary and posts the newest blocks', async () => {
    const app = h.createApp();
    await seed(app);
    const backlog = DISCORD_BACKLOG_MAX_BLOCKS + 50;
    h.discord.isDown = true;
    mineFinal(h, backlog);
    await app.components.collector.tick();
    await tickDiscord(app);
    h.discord.isDown = false;
    h.clock += BACKOFF_BASE_MS;

    await tickDiscord(app);

    const [summary, ...batches] = h.discord.accepted();
    expect(summary?.embeds).toHaveLength(1);
    expect(summary?.embeds[0]?.title).toBe('⏩ Discord tertinggal');
    expect(summary?.embeds[0]?.description).toContain('50 block (#101–#150)');
    expect(batches).toHaveLength(DISCORD_BACKLOG_MAX_BLOCKS / 10);
    expect(h.discord.postedBlocks()).toEqual(range(151, 150 + DISCORD_BACKLOG_MAX_BLOCKS));
  });

  it('never posts a block orphaned before it was final, only the branch that won', async () => {
    const app = h.createApp();
    await seed(app);
    h.chain.mine();
    h.chain.mine();
    h.chain.mine();
    await app.components.collector.tick();
    await tickDiscord(app);
    expect(h.discord.posts).toEqual([]);

    // 102 and 103 lose to a longer branch 102'..104'; then 104' becomes final.
    h.chain.reorg(2, 3);
    for (let i = 0; i < BLOCKS_ON_TOP_FOR_FINAL; i += 1) h.chain.mine();
    // The first tick resolves the fork up to the first new-branch block; the next catches up.
    await app.components.collector.tick();
    await app.components.collector.tick();
    expect(app.components.blocks.getTip()?.number).toBe(h.chain.head);
    await tickDiscord(app);

    expect(h.discord.postedBlocks()).toEqual(range(FIRST_NEW_BLOCK, 104));
    expect(postedHashes(h)).toEqual(
      range(FIRST_NEW_BLOCK, 104).map((n) => h.chain.blocks[n]?.hash),
    );
  });

  it('prints the payloads in dry-run instead of posting them', async () => {
    const printed: string[] = [];
    const app = h.createApp(
      { isDryRun: true, discordWebhookUrl: null },
      { dryRunPrint: (text) => printed.push(text) },
    );
    await seed(app);
    mineFinal(h, 1);
    await app.components.collector.tick();
    await tickDiscord(app);

    expect(h.discord.posts).toEqual([]);
    expect(printed.join('')).toContain('#101');
  });
});
