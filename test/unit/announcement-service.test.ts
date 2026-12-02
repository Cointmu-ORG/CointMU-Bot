import { verifyMessage } from 'ethers';
import { describe, expect, it } from 'vitest';
import { FEED_MAX_AGE_MS } from '../../src/announcements/publisher.js';
import { RetentionJob } from '../../src/maintenance/retention.js';
import { BlocksRepo } from '../../src/db/blocks-repo.js';
import {
  ADMIN_ID,
  AnnouncementFixture,
  draftInput,
  HOUR_MS,
  T0,
} from '../support/announcements.js';
import { silentLog } from '../support/harness.js';

describe('AnnouncementService + FeedPublisher', () => {
  it('keeps drafts out of the feed and adds them, signed, once published', async () => {
    const f = new AnnouncementFixture();
    const created = await f.service.createDraft(draftInput(), ADMIN_ID);
    if (!created.ok) throw new Error('draft rejected');
    await f.publisher.refresh();
    expect(f.feedIds()).toEqual([]);

    await f.service.publish(created.value.id, ADMIN_ID);

    expect(f.feedIds()).toEqual([created.value.id]);
    const feed = f.publisher.current();
    expect(feed && verifyMessage(feed.payload, feed.signature)).toBe(f.signer.address);
  });

  it('publishes a draft once, even on a double click', async () => {
    const f = new AnnouncementFixture();
    const id = await f.published();

    const again = await f.service.publish(id, ADMIN_ID);

    expect(again).toEqual({ ok: false, errors: [`\`${id}\` is not a draft`] });
  });

  it('shows a scheduled announcement from its start and drops it at its end', async () => {
    const f = new AnnouncementFixture();
    const id = await f.published({ startAt: T0 + HOUR_MS, endAt: T0 + 2 * HOUR_MS });
    expect(f.feedIds()).toEqual([]);

    f.clock = T0 + HOUR_MS;
    await f.publisher.tick();
    expect(f.feedIds()).toEqual([id]);

    f.clock = T0 + 2 * HOUR_MS;
    await f.publisher.tick();
    expect(f.feedIds()).toEqual([]);
  });

  it('re-signs an unchanged feed only once it gets old', async () => {
    const f = new AnnouncementFixture();
    await f.published();
    const first = f.publisher.current();

    f.clock = T0 + 1;
    await f.publisher.tick();
    expect(f.publisher.current()).toBe(first);

    f.clock = T0 + FEED_MAX_AGE_MS;
    await f.publisher.tick();
    expect(f.publisher.current()).not.toBe(first);
  });

  it('updates the feed right away when a published announcement is edited', async () => {
    const f = new AnnouncementFixture();
    const id = await f.published();

    const edited = await f.service.update(id, draftInput({ title: 'New title' }), ADMIN_ID);

    expect(edited.ok).toBe(true);
    expect(f.publisher.current()?.payload).toContain('New title');
  });

  it('withdraws: removed from the feed and no longer editable', async () => {
    const f = new AnnouncementFixture();
    const id = await f.published();

    const withdrawn = await f.service.withdraw(id, ADMIN_ID);
    const edit = await f.service.update(id, draftInput(), ADMIN_ID);

    expect(withdrawn.ok).toBe(true);
    expect(f.feedIds()).toEqual([]);
    expect(edit.ok).toBe(false);
  });

  it('discards drafts only', async () => {
    const f = new AnnouncementFixture();
    const created = await f.service.createDraft(draftInput(), ADMIN_ID);
    const publishedId = await f.published();
    if (!created.ok) throw new Error('draft rejected');

    expect((await f.service.discard(created.value.id, ADMIN_ID)).ok).toBe(true);
    expect(f.service.get(created.value.id)).toBeNull();
    expect((await f.service.discard(publishedId, ADMIN_ID)).ok).toBe(false);
  });

  it('audits every action with the acting admin', async () => {
    const f = new AnnouncementFixture();
    const id = await f.published();
    await f.service.withdraw(id, ADMIN_ID);

    expect(f.sink.posts).toHaveLength(3);
    expect(f.sink.posts.map((p) => p.split(` ${id}`)[0])).toEqual([
      expect.stringContaining(`<@${ADMIN_ID}> created draft`),
      expect.stringContaining(`<@${ADMIN_ID}> published`),
      expect.stringContaining(`<@${ADMIN_ID}> withdrew`),
    ]);
  });

  it('keeps working when the audit channel fails', async () => {
    const f = new AnnouncementFixture();
    f.sink.post = () => Promise.reject(new Error('missing access'));

    await expect(f.published()).resolves.toMatch(/^[0-9a-f]{10}$/);
  });

  it('retention deletes announcements that ended before the cutoff', async () => {
    const f = new AnnouncementFixture();
    const id = await f.published();
    const blocks = new BlocksRepo(f.db);
    f.db.exec(`INSERT INTO blocks (hash, number, parent_hash, miner, timestamp, difficulty, nonce,
      mix_hash, tx_count, first_seen_at, status, created_at, updated_at)
      VALUES ('0x1', 1, '0x0', '0xm', 1, '1', '0x1', '0x2', 0, 1, 'canonical', 1, 1)`);
    const retentionMs = 30 * 24 * HOUR_MS;
    const endAt = T0 + HOUR_MS;
    const retentionAt = (now: number) =>
      new RetentionJob({
        db: f.db,
        blocks,
        retentionMs,
        keepRecentBlocks: 1,
        isAnnouncing: () => true,
        isDiscordEnabled: false,
        log: silentLog,
        now: () => now,
      });

    await retentionAt(endAt + retentionMs - 1).tick();
    expect(f.service.get(id)).not.toBeNull();

    await retentionAt(endAt + retentionMs + 1).tick();
    expect(f.service.get(id)).toBeNull();
  });
});
