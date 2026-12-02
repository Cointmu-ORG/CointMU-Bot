import { verifyMessage } from 'ethers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WindowRateLimiter } from '../../src/http/rate-limit.js';
import {
  FEED_PATH,
  PUSH_TOKENS_PATH,
  startHttpServer,
  type RunningHttpServer,
} from '../../src/http/server.js';
import { AnnouncementFixture } from '../support/announcements.js';
import { silentLog } from '../support/harness.js';

const TOKEN = 'ExponentPushToken[abc_DEF-123]';
const RATE_LIMIT = 3;

describe('announcement HTTP server', () => {
  let f: AnnouncementFixture;
  let server: RunningHttpServer;
  let base: string;

  beforeEach(async () => {
    f = new AnnouncementFixture();
    server = await startHttpServer(0, '127.0.0.1', {
      feed: () => f.publisher.current(),
      tokens: f.tokens,
      limiter: new WindowRateLimiter(RATE_LIMIT, 60_000),
      isBehindProxy: false,
      log: silentLog,
      now: () => f.clock,
    });
    base = `http://127.0.0.1:${server.port}`;
  });

  afterEach(() => server.close());

  const postToken = (body: string) =>
    fetch(`${base}${PUSH_TOKENS_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });

  it('answers 503 before the first feed is signed', async () => {
    const response = await fetch(`${base}${FEED_PATH}`);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: { code: 'FEED_NOT_READY', message: 'feed not ready' },
    });
  });

  it('serves the signed feed', async () => {
    const id = await f.published();

    const response = await fetch(`${base}${FEED_PATH}`);
    const feed = (await response.json()) as { payload: string; signature: string };

    expect(response.status).toBe(200);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(verifyMessage(feed.payload, feed.signature)).toBe(f.signer.address);
    expect(feed.payload).toContain(id);
  });

  it('registers a valid Expo token once', async () => {
    expect((await postToken(JSON.stringify({ token: TOKEN }))).status).toBe(204);
    expect((await postToken(JSON.stringify({ token: TOKEN }))).status).toBe(204);

    expect(f.tokens.list()).toEqual([TOKEN]);
  });

  it.each([
    ['not json', 'nope'],
    ['wrong shape', JSON.stringify({ token: 'apns:abc' })],
    ['extra fields', JSON.stringify({ token: TOKEN, userId: 1 })],
  ])('rejects %s with 400', async (_label, body) => {
    const response = await postToken(body);

    expect(response.status).toBe(400);
    expect(f.tokens.list()).toEqual([]);
  });

  it('rejects bodies over 1 KiB with 413', async () => {
    const response = await postToken(JSON.stringify({ token: `x${'a'.repeat(2048)}` }));

    expect(response.status).toBe(413);
  });

  it('rate-limits token registration per client', async () => {
    const statuses: number[] = [];
    for (let i = 0; i <= RATE_LIMIT; i++) {
      statuses.push((await postToken(JSON.stringify({ token: TOKEN }))).status);
    }

    expect(statuses).toEqual([204, 204, 204, 429]);
  });

  it('answers unknown paths with 404 and wrong methods with 405', async () => {
    expect((await fetch(`${base}/v1/push-tokens/list`)).status).toBe(404);
    const wrong = await fetch(`${base}${FEED_PATH}`, { method: 'POST' });

    expect(wrong.status).toBe(405);
    expect(wrong.headers.get('allow')).toBe('GET');
  });
});

describe('WindowRateLimiter', () => {
  it('opens a fresh window per key once the old one ends', () => {
    const limiter = new WindowRateLimiter(1, 1000);

    expect(limiter.tryHit('a', 0)).toBe(true);
    expect(limiter.tryHit('a', 999)).toBe(false);
    expect(limiter.tryHit('b', 999)).toBe(true);
    expect(limiter.tryHit('a', 1000)).toBe(true);
  });
});
