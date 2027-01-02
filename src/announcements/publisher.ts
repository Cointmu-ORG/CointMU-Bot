import type { Wallet } from 'ethers';
import type { AnnouncementsRepo } from '../db/announcements-repo.js';
import type { Logger } from '../logger.js';
import { buildFeedPayload, signFeed, type SignedFeed } from './feed.js';

/** How often the feed is checked for items that started or ended on their own. */
export const FEED_TICK_INTERVAL_MS = 30_000;
/** A feed is re-signed at least this often, so issuedAt stays fresh for clients. */
export const FEED_MAX_AGE_MS = 3_600_000;

export interface FeedPublisherDeps {
  readonly repo: AnnouncementsRepo;
  readonly signer: Wallet;
  readonly log: Logger;
  readonly now: () => number;
  readonly posSwitchAt: string | null;
}

/**
 * Keeps the current signed feed in memory. It is rebuilt right after every admin change
 * (refresh) and by the loop (tick) when an item starts or ends, or when it got old.
 */
export class FeedPublisher {
  private feed: SignedFeed | null = null;
  private fingerprint = '';
  private signedAt = 0;
  /** Serializes signing so an older build can never overwrite a newer one. */
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly deps: FeedPublisherDeps) {}

  /** Null only before the first refresh. */
  current(): SignedFeed | null {
    return this.feed;
  }

  get signerAddress(): string {
    return this.deps.signer.address;
  }

  refresh(): Promise<void> {
    return this.enqueue(true);
  }

  tick(): Promise<void> {
    return this.enqueue(false);
  }

  private enqueue(isForced: boolean): Promise<void> {
    // A failed build was already reported to its own caller; it must not block the next one.
    const next = this.queue.catch(() => undefined).then(() => this.rebuild(isForced));
    this.queue = next;
    return next;
  }

  private async rebuild(isForced: boolean): Promise<void> {
    const now = this.deps.now();
    const active = this.deps.repo.listActive(now);
    const fingerprint = active.map((a) => `${a.id}@${a.updatedAt}`).join(',');
    const isStale = now - this.signedAt >= FEED_MAX_AGE_MS;
    if (!isForced && !isStale && fingerprint === this.fingerprint) return;
    this.feed = await signFeed(
      buildFeedPayload(active, now, this.deps.posSwitchAt),
      this.deps.signer,
    );
    this.fingerprint = fingerprint;
    this.signedAt = now;
    this.deps.log.info('announcement feed signed', { items: active.length });
  }
}
