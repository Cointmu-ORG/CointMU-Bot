import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { verifyMessage } from 'ethers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { App } from '../../src/app.js';
import {
  ADMIN_ID,
  draftInput,
  LINK_ALLOWLIST,
  TEST_SIGNING_KEY,
} from '../support/announcements.js';
import { Harness } from '../support/harness.js';
import { readJsonBody } from '../support/http.js';

const TOKEN = 'ExponentPushToken[integration]';

interface FeedBody {
  readonly payload: string;
  readonly signature: string;
  readonly signer: string;
}

describe('announcements (app + HTTP + mock Expo)', () => {
  let h: Harness;
  let expo: Server;
  let expoUrl: string;
  const pushed: unknown[] = [];

  beforeEach(async () => {
    h = new Harness();
    await h.start();
    pushed.length = 0;
    expo = createServer((req, res) => {
      void readJsonBody(req).then((body) => {
        const messages = body as unknown[];
        pushed.push(...messages);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ data: messages.map(() => ({ status: 'ok', id: 'r' })) }));
      });
    });
    await new Promise<void>((resolve) => expo.listen(0, '127.0.0.1', resolve));
    expoUrl = `http://127.0.0.1:${(expo.address() as AddressInfo).port}/push`;
  });

  afterEach(async () => {
    await h.close();
    await new Promise((resolve) => expo.close(resolve));
  });

  async function startApp(): Promise<{ app: App; base: string }> {
    const app = h.createApp(
      {
        announcements: {
          signingKey: TEST_SIGNING_KEY,
          linkAllowlist: LINK_ALLOWLIST,
          httpPort: 0,
          isBehindProxy: false,
          discord: null,
          expoAccessToken: null,
          posSwitchAt: null,
        },
      },
      { expoPushUrl: expoUrl },
    );
    await app.start(new AbortController().signal);
    return { app, base: `http://127.0.0.1:${app.components.announcements?.httpPort()}` };
  }

  it('serves a signed feed, takes push tokens and pushes a published announcement', async () => {
    const { app, base } = await startApp();
    const module = app.components.announcements;
    if (!module) throw new Error('announcements off');

    const empty = (await (await fetch(`${base}/v1/announcements`)).json()) as FeedBody;
    expect(JSON.parse(empty.payload)).toMatchObject({ version: 1, items: [] });

    const register = await fetch(`${base}/v1/push-tokens`, {
      method: 'POST',
      body: JSON.stringify({ token: TOKEN }),
    });
    expect(register.status).toBe(204);

    const created = await module.service.createDraft(draftInput({ startAt: h.clock }), ADMIN_ID);
    if (!created.ok) throw new Error(created.errors.join());
    await module.service.publish(created.value.id, ADMIN_ID);
    await module.dispatcher.tick();

    const feed = (await (await fetch(`${base}/v1/announcements`)).json()) as FeedBody;
    expect(verifyMessage(feed.payload, feed.signature)).toBe(feed.signer);
    expect(JSON.parse(feed.payload)).toMatchObject({ items: [{ id: created.value.id }] });
    expect(pushed).toEqual([expect.objectContaining({ to: TOKEN, title: 'Node upgrade' })]);
    expect(h.logText()).not.toContain(TEST_SIGNING_KEY.slice(2));
  });

  it('closes the HTTP server on stop', async () => {
    const { app, base } = await startApp();

    await h.stopApp(app);

    await expect(fetch(`${base}/v1/announcements`)).rejects.toThrow();
  });
});
