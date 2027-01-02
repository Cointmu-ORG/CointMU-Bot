import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config.js';

const base = {
  RPC_URL: 'http://127.0.0.1:8545',
  DISCORD_WEBHOOK_BLOCK_UPDATE: 'https://discord.com/api/webhooks/1/token',
};
const SIGNING_KEY = `0x${'ab'.repeat(32)}`;
/** Fake 18-digit snowflakes, built at runtime so secret scanners don't mistake them for ids. */
const GUILD_ID = '1'.repeat(18);
const CHANNEL_ID = '2'.repeat(18);
const DISCORD = {
  DISCORD_BOT_TOKEN: 'discord-bot-secret',
  DISCORD_GUILD_ID: GUILD_ID,
  DISCORD_AUDIT_CHANNEL_ID: CHANNEL_ID,
};

function issuesOf(env: Record<string, string>): readonly string[] {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.issues;
    throw error;
  }
  return [];
}

describe('announcement config', () => {
  it('is off without ANNOUNCE_SIGNING_KEY', () => {
    expect(loadConfig(base).announcements).toBeNull();
  });

  it('turns on with the key, port and Discord settings', () => {
    const config = loadConfig({
      ...base,
      ...DISCORD,
      ANNOUNCE_SIGNING_KEY: SIGNING_KEY,
      HTTP_PORT: '8080',
    });

    expect(config.announcements).toEqual({
      signingKey: SIGNING_KEY,
      linkAllowlist: ['https://docs.cointmu.net/', 'https://github.com/Cointmu-ORG/'],
      httpPort: 8080,
      isBehindProxy: false,
      discord: {
        token: 'discord-bot-secret',
        guildId: GUILD_ID,
        auditChannelId: CHANNEL_ID,
      },
      expoAccessToken: null,
      posSwitchAt: null,
    });
  });

  it('takes a PoS switch time with a zone, and refuses one without', () => {
    const env = { ...base, ...DISCORD, ANNOUNCE_SIGNING_KEY: SIGNING_KEY, HTTP_PORT: '8080' };
    const switchAt = '2027-01-07T00:00:00+07:00';

    expect(loadConfig({ ...env, ANNOUNCE_POS_SWITCH_AT: switchAt }).announcements).toMatchObject({
      posSwitchAt: switchAt,
    });
    expect(issuesOf({ ...env, ANNOUNCE_POS_SWITCH_AT: '2027-01-07 00:00' })[0]).toMatch(
      /^ANNOUNCE_POS_SWITCH_AT: must be ISO 8601/,
    );
  });

  it('needs no Discord settings in dry-run', () => {
    const config = loadConfig({
      RPC_URL: base.RPC_URL,
      DRY_RUN: 'true',
      ANNOUNCE_SIGNING_KEY: SIGNING_KEY,
      HTTP_PORT: '8080',
    });

    expect(config.announcements?.discord).toBeNull();
  });

  it('lists every missing companion setting', () => {
    expect(issuesOf({ ...base, ANNOUNCE_SIGNING_KEY: SIGNING_KEY })).toEqual([
      'HTTP_PORT: required when ANNOUNCE_SIGNING_KEY is set',
      'DISCORD_BOT_TOKEN: required when ANNOUNCE_SIGNING_KEY is set',
      'DISCORD_GUILD_ID: required when ANNOUNCE_SIGNING_KEY is set',
      'DISCORD_AUDIT_CHANNEL_ID: required when ANNOUNCE_SIGNING_KEY is set',
    ]);
  });

  it('refuses Discord or HTTP settings without a signing key', () => {
    expect(issuesOf({ ...base, ...DISCORD })).toEqual([
      'ANNOUNCE_SIGNING_KEY: required when DISCORD_BOT_TOKEN or HTTP_PORT is set',
    ]);
  });

  it('rejects a malformed key without echoing it', () => {
    const issues = issuesOf({ ...base, ANNOUNCE_SIGNING_KEY: '0xsecret-not-hex' });

    expect(issues).toEqual(['ANNOUNCE_SIGNING_KEY: must be 0x followed by 64 hex characters']);
    expect(issues.join()).not.toContain('secret-not-hex');
  });

  it.each(['http://docs.cointmu.net/', 'https://docs.cointmu.net', 'not-a-url'])(
    'rejects link allowlist prefix %s',
    (prefix) => {
      const issues = issuesOf({ ...base, ANNOUNCE_LINK_ALLOWLIST: prefix });

      expect(issues[0]).toMatch(/^ANNOUNCE_LINK_ALLOWLIST\.0: /);
    },
  );
});
