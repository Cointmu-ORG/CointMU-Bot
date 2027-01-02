import { verifyMessage } from 'ethers';
import { describe, expect, it } from 'vitest';
import { buildFeedPayload, signFeed } from '../../src/announcements/feed.js';
import { parseWibInput, toWibInput, toWibIso } from '../../src/announcements/time.js';
import { isAllowedLink, validateDraft } from '../../src/announcements/validate.js';
import { AnnouncementStatus, type Announcement } from '../../src/announcements/model.js';
import { Wallet } from 'ethers';
import {
  draftInput,
  HOUR_MS,
  LINK_ALLOWLIST,
  T0,
  TEST_SIGNING_KEY,
} from '../support/announcements.js';

describe('WIB time', () => {
  it('reads admin input as UTC+7 and prints ISO with +07:00', () => {
    const epoch = parseWibInput('2026-12-03 10:00');

    expect(epoch).toBe(Date.UTC(2026, 11, 3, 3, 0));
    expect(toWibIso(epoch ?? 0)).toBe('2026-12-03T10:00:00+07:00');
    expect(toWibInput(epoch ?? 0)).toBe('2026-12-03 10:00');
  });

  it.each(['2026-02-30 10:00', '2026-12-03 24:00', '2026-12-03', '03-12-2026 10:00', ''])(
    'rejects %j',
    (text) => {
      expect(parseWibInput(text)).toBeNull();
    },
  );
});

describe('isAllowedLink', () => {
  it.each([
    'https://docs.cointmu.net/mining',
    'https://github.com/Cointmu-ORG/CointMU-App/releases',
  ])('accepts %s', (link) => {
    expect(isAllowedLink(link, LINK_ALLOWLIST)).toBe(true);
  });

  it.each([
    'http://docs.cointmu.net/mining',
    'https://docs.cointmu.net.evil.example/',
    'https://evil.example/https://docs.cointmu.net/',
    'https://github.com/Cointmu-ORG/../evil/repo',
    'https://github.com/Cointmu-ORG-fake/repo',
    'https://user:pass@docs.cointmu.net/',
    'javascript:alert(1)',
    'not a url',
  ])('rejects %s', (link) => {
    expect(isAllowedLink(link, LINK_ALLOWLIST)).toBe(false);
  });
});

describe('validateDraft', () => {
  it('accepts a valid draft, orders platforms and treats an empty link as none', () => {
    const result = validateDraft(
      draftInput({ platforms: ['cli', 'desktop'], link: '  ' }),
      T0,
      LINK_ALLOWLIST,
    );

    expect(result).toMatchObject({
      ok: true,
      draft: { platforms: ['desktop', 'cli'], link: null },
    });
  });

  it('forces warnings to be non-dismissible', () => {
    const result = validateDraft(
      draftInput({ type: 'warning', isDismissible: true }),
      T0,
      LINK_ALLOWLIST,
    );

    expect(result).toMatchObject({ ok: true, draft: { isDismissible: false } });
  });

  it('lists every problem', () => {
    const result = validateDraft(
      draftInput({
        type: 'urgent',
        title: '',
        platforms: [],
        minVersion: '2.0',
        startAt: null,
      }),
      T0,
      LINK_ALLOWLIST,
    );

    expect(result.ok).toBe(false);
    const errors = result.ok ? [] : result.errors.join('\n');
    for (const field of ['type', 'title', 'platforms', 'minVersion', 'startAt']) {
      expect(errors).toContain(field);
    }
  });

  it.each([
    ['end before start', { endAt: T0 - 1 }, 'end: must be after start'],
    [
      'already ended',
      { startAt: T0 - 2 * HOUR_MS, endAt: T0 - HOUR_MS },
      'end: must be in the future',
    ],
    [
      'min above max',
      { minVersion: '1.10.0', maxVersion: '1.9.0' },
      'minVersion: must not be above maxVersion',
    ],
    ['foreign link', { link: 'https://evil.example/' }, 'link: must be https'],
  ])('rejects %s', (_label, overrides, message) => {
    const result = validateDraft(draftInput(overrides), T0, LINK_ALLOWLIST);

    expect(result.ok ? [] : result.errors.join('\n')).toContain(message);
  });
});

describe('signed feed', () => {
  const announcement: Announcement = {
    ...draftInput({ link: 'https://docs.cointmu.net/x', minVersion: '1.2.0' }),
    type: 'maintenance',
    platforms: ['mobile'],
    startAt: T0,
    endAt: T0 + HOUR_MS,
    id: 'abcdef0123',
    status: AnnouncementStatus.PUBLISHED,
    createdBy: '1',
    pushedAt: null,
    updatedAt: T0,
  };

  it('carries the spec fields and verifies against the signer address', async () => {
    const wallet = new Wallet(TEST_SIGNING_KEY);
    const feed = await signFeed(buildFeedPayload([announcement], T0, null), wallet);

    expect(verifyMessage(feed.payload, feed.signature)).toBe(wallet.address);
    expect(JSON.parse(feed.payload)).toEqual({
      version: 1,
      issuedAt: '2026-12-02T12:00:00+07:00',
      items: [
        {
          id: 'abcdef0123',
          type: 'maintenance',
          title: 'Node upgrade',
          message: 'RPC is down for 30 minutes.',
          platforms: ['mobile'],
          minVersion: '1.2.0',
          startAt: '2026-12-02T12:00:00+07:00',
          endAt: '2026-12-02T13:00:00+07:00',
          link: 'https://docs.cointmu.net/x',
          dismissible: true,
        },
      ],
    });
  });

  it('carries the PoS switch time only when it is set', () => {
    const switchAt = '2027-01-07T00:00:00+07:00';

    expect(buildFeedPayload([], T0, switchAt).posSwitch).toEqual({ switchAt });
    expect(buildFeedPayload([], T0, null)).not.toHaveProperty('posSwitch');
  });

  it('fails verification once the payload is altered', async () => {
    const wallet = new Wallet(TEST_SIGNING_KEY);
    const feed = await signFeed(buildFeedPayload([announcement], T0, null), wallet);
    const tampered = feed.payload.replace('Node upgrade', 'Send CMU to 0xevil');

    expect(verifyMessage(tampered, feed.signature)).not.toBe(wallet.address);
  });
});
