import { Wallet } from 'ethers';
import { AuditLog, type AuditSink } from '../../src/announcements/audit.js';
import { FeedPublisher } from '../../src/announcements/publisher.js';
import { AnnouncementService } from '../../src/announcements/service.js';
import type { DraftInput } from '../../src/announcements/validate.js';
import { AnnouncementsRepo } from '../../src/db/announcements-repo.js';
import { openDatabase, type Db } from '../../src/db/database.js';
import { PushTokensRepo } from '../../src/db/push-tokens-repo.js';
import { silentLog } from './harness.js';

/** Deterministic test-only key; never used outside tests. */
export const TEST_SIGNING_KEY = `0x${'11'.repeat(32)}`;
export const LINK_ALLOWLIST = ['https://docs.cointmu.net/', 'https://github.com/Cointmu-ORG/'];
export const ADMIN_ID = '111111111111111111';
export const HOUR_MS = 3_600_000;
/** 2026-12-02 12:00 WIB. */
export const T0 = Date.UTC(2026, 11, 2, 5, 0);

export function draftInput(overrides: Partial<DraftInput> = {}): DraftInput {
  return {
    type: 'maintenance',
    title: 'Node upgrade',
    message: 'RPC is down for 30 minutes.',
    platforms: ['desktop', 'mobile', 'cli'],
    minVersion: null,
    maxVersion: null,
    startAt: T0,
    endAt: T0 + HOUR_MS,
    link: null,
    isDismissible: true,
    ...overrides,
  };
}

export class RecordingSink implements AuditSink {
  readonly posts: string[] = [];

  post(text: string): Promise<void> {
    this.posts.push(text);
    return Promise.resolve();
  }
}

/** In-memory DB + repo + publisher + service with a settable clock. */
export class AnnouncementFixture {
  clock = T0;
  readonly db: Db = openDatabase(':memory:');
  readonly repo = new AnnouncementsRepo(this.db);
  readonly tokens = new PushTokensRepo(this.db);
  readonly sink = new RecordingSink();
  readonly audit = new AuditLog(this.sink, silentLog);
  readonly signer = new Wallet(TEST_SIGNING_KEY);
  readonly publisher = new FeedPublisher({
    repo: this.repo,
    signer: this.signer,
    log: silentLog,
    now: () => this.clock,
    posSwitchAt: null,
  });
  readonly service = new AnnouncementService({
    repo: this.repo,
    publisher: this.publisher,
    audit: this.audit,
    linkAllowlist: LINK_ALLOWLIST,
    now: () => this.clock,
  });

  /** Creates and publishes; throws when validation fails. */
  async published(overrides: Partial<DraftInput> = {}): Promise<string> {
    const created = await this.service.createDraft(draftInput(overrides), ADMIN_ID);
    if (!created.ok) throw new Error(created.errors.join('; '));
    const published = await this.service.publish(created.value.id, ADMIN_ID);
    if (!published.ok) throw new Error(published.errors.join('; '));
    return created.value.id;
  }

  /** Ids in the currently served feed, after checking its signature. */
  feedIds(): string[] {
    const feed = this.publisher.current();
    if (!feed) throw new Error('no feed yet');
    const payload = JSON.parse(feed.payload) as { items: { id: string }[] };
    return payload.items.map((item) => item.id);
  }
}
