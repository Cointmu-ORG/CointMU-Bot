import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { AuditLog } from '../../src/announcements/audit.js';
import { PushDispatcher } from '../../src/push/dispatcher.js';
import {
  ExpoPushError,
  HttpExpoPush,
  type PushMessage,
  type PushSender,
  type PushTicket,
} from '../../src/push/expo-client.js';
import { AnnouncementFixture, HOUR_MS, T0 } from '../support/announcements.js';
import { silentLog } from '../support/harness.js';
import { readJsonBody } from '../support/http.js';

const token = (n: number) => `ExponentPushToken[t${n}]`;
const DEAD_TOKEN = token(7);

class FakeSender implements PushSender {
  readonly batches: PushMessage[][] = [];

  send(messages: readonly PushMessage[]): Promise<PushTicket[]> {
    this.batches.push([...messages]);
    return Promise.resolve(
      messages.map((m) =>
        m.to === DEAD_TOKEN
          ? { isOk: false, error: 'DeviceNotRegistered' }
          : { isOk: true, error: null },
      ),
    );
  }
}

function setup(tokenCount: number) {
  const f = new AnnouncementFixture();
  for (let n = 0; n < tokenCount; n++) f.tokens.register(token(n), T0 + n);
  const sender = new FakeSender();
  const dispatcher = new PushDispatcher({
    announcements: f.repo,
    tokens: f.tokens,
    sender,
    audit: new AuditLog(f.sink, silentLog),
    log: silentLog,
    now: () => f.clock,
  });
  return { f, sender, dispatcher };
}

describe('PushDispatcher', () => {
  it('pushes a live mobile announcement once, in batches of 100, and drops dead tokens', async () => {
    const { f, sender, dispatcher } = setup(250);
    const id = await f.published({ title: 'Update ready', link: 'https://docs.cointmu.net/u' });

    await dispatcher.tick();
    await dispatcher.tick();

    expect(sender.batches.map((b) => b.length)).toEqual([100, 100, 50]);
    expect(sender.batches[0]?.[0]).toEqual({
      to: token(0),
      title: 'Update ready',
      body: 'RPC is down for 30 minutes.',
      data: { announcementId: id, type: 'maintenance', link: 'https://docs.cointmu.net/u' },
    });
    expect(f.tokens.list()).toHaveLength(249);
    expect(f.tokens.list()).not.toContain(DEAD_TOKEN);
    expect(f.sink.posts.at(-1)).toContain('249 sent, 1 failed, 1 invalid token(s) removed');
  });

  it('skips announcements that do not target mobile', async () => {
    const { f, sender, dispatcher } = setup(3);
    await f.published({ platforms: ['desktop', 'cli'] });

    await dispatcher.tick();

    expect(sender.batches).toEqual([]);
  });

  it('waits for a scheduled announcement to start', async () => {
    const { f, sender, dispatcher } = setup(1);
    await f.published({ startAt: T0 + HOUR_MS, endAt: T0 + 2 * HOUR_MS });

    await dispatcher.tick();
    expect(sender.batches).toHaveLength(0);

    f.clock = T0 + HOUR_MS;
    await dispatcher.tick();
    expect(sender.batches).toHaveLength(1);
  });

  it('retries on the next tick when Expo fails', async () => {
    const { f, sender, dispatcher } = setup(1);
    await f.published();
    const send = sender.send.bind(sender);
    sender.send = () => Promise.reject(new ExpoPushError('expo push failed (503)'));

    await expect(dispatcher.tick()).rejects.toThrow(ExpoPushError);
    sender.send = send;
    await dispatcher.tick();

    expect(sender.batches).toHaveLength(1);
  });
});

describe('HttpExpoPush', () => {
  let close: (() => void) | null = null;
  afterEach(() => close?.());

  async function serve(status: number, body: unknown): Promise<{ url: string; seen: unknown[] }> {
    const seen: unknown[] = [];
    const server = createServer((req, res) => {
      void readJsonBody(req).then((json) => {
        seen.push({ json, auth: req.headers.authorization });
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    close = () => server.close();
    return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, seen };
  }

  const message: PushMessage = { to: token(1), title: 't', body: 'b', data: {} };

  it('maps tickets in order and sends the access token', async () => {
    const { url, seen } = await serve(200, {
      data: [
        { status: 'ok', id: 'x' },
        { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } },
      ],
    });

    const tickets = await new HttpExpoPush('expo-secret', url).send([message, message]);

    expect(tickets).toEqual([
      { isOk: true, error: null },
      { isOk: false, error: 'DeviceNotRegistered' },
    ]);
    const sent = { ...message, sound: 'default', priority: 'high' };
    expect(seen[0]).toMatchObject({ auth: 'Bearer expo-secret', json: [sent, sent] });
  });

  it('throws when the whole request fails', async () => {
    const { url } = await serve(500, { errors: [{ code: 'INTERNAL' }] });

    await expect(new HttpExpoPush(null, url).send([message])).rejects.toThrow(ExpoPushError);
  });
});
