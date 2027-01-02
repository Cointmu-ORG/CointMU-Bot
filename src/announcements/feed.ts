import type { Wallet } from 'ethers';
import type { Announcement, AnnouncementType, Platform } from './model.js';
import { toWibIso } from './time.js';

export const FEED_VERSION = 1;

/** One item as clients receive it (spec #22); optional fields are omitted, never null. */
export interface FeedItem {
  readonly id: string;
  readonly type: AnnouncementType;
  readonly title: string;
  readonly message: string;
  readonly platforms: readonly Platform[];
  readonly minVersion?: string;
  readonly maxVersion?: string;
  readonly startAt: string;
  readonly endAt: string;
  readonly link?: string;
  readonly dismissible: boolean;
}

export interface FeedPayload {
  readonly version: typeof FEED_VERSION;
  /** Clients may reject a feed issued too long ago (the bot re-signs at least hourly). */
  readonly issuedAt: string;
  readonly items: readonly FeedItem[];
  /** Moves the desktop app's PoS switch date; omitted, the app uses its built-in date. */
  readonly posSwitch?: { readonly switchAt: string };
}

/**
 * What GET /v1/announcements serves. `payload` is the exact signed string (EIP-191
 * personal_sign), so clients verify it byte for byte before JSON.parse. `signer` is
 * informational only: clients compare the recovered address with the one they embed.
 */
export interface SignedFeed {
  readonly payload: string;
  readonly signature: string;
  readonly signer: string;
}

export function toFeedItem(a: Announcement): FeedItem {
  return {
    id: a.id,
    type: a.type,
    title: a.title,
    message: a.message,
    platforms: a.platforms,
    ...(a.minVersion ? { minVersion: a.minVersion } : {}),
    ...(a.maxVersion ? { maxVersion: a.maxVersion } : {}),
    startAt: toWibIso(a.startAt),
    endAt: toWibIso(a.endAt),
    ...(a.link ? { link: a.link } : {}),
    dismissible: a.isDismissible,
  };
}

export function buildFeedPayload(
  active: readonly Announcement[],
  now: number,
  posSwitchAt: string | null,
): FeedPayload {
  return {
    version: FEED_VERSION,
    issuedAt: toWibIso(now),
    items: active.map(toFeedItem),
    ...(posSwitchAt ? { posSwitch: { switchAt: posSwitchAt } } : {}),
  };
}

export async function signFeed(payload: FeedPayload, signer: Wallet): Promise<SignedFeed> {
  const text = JSON.stringify(payload);
  return { payload: text, signature: await signer.signMessage(text), signer: signer.address };
}
