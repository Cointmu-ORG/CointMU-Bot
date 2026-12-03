import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Harness, waitFor } from '../support/harness.js';

/** testConfig uses CONFIRMATIONS=6: block 101 is final once 106 is mined. */
const BLOCKS_UNTIL_101_FINAL = 6;

describe('the running app (mock RPC + mock Discord)', () => {
  let h: Harness;

  beforeEach(async () => {
    h = new Harness();
    await h.start();
  });

  afterEach(async () => {
    expect(h.chain.forbiddenCalls()).toEqual([]);
    await h.close();
  });

  it('runs end to end on timers and shuts down cleanly', async () => {
    const app = h.createApp();
    await app.start(new AbortController().signal);
    await waitFor(() => app.components.blocks.getTip()?.number === 100);

    for (let i = 0; i < BLOCKS_UNTIL_101_FINAL; i += 1) h.chain.mine();
    await waitFor(() => h.discord.postedBlocks().includes(101));
    await h.stopApp(app);

    expect(h.discord.postedBlocks()).toEqual([101]);
    expect(app.components.db.open).toBe(false);
  });

  it('keeps retrying when the node is unreachable at startup (e.g. a wrong RPC_URL)', async () => {
    h.chain.isDown = true;
    const app = h.createApp();
    const startup = new AbortController();
    const started = app.start(startup.signal).catch(() => undefined);

    await waitFor(() => app.components.health.snapshot().consecutiveFailures >= 1, 8_000);

    expect(app.components.blocks.getTip()).toBeNull();
    expect(h.discord.posts).toEqual([]);
    startup.abort();
    await started;
  });
});
