import { z } from 'zod';
import type { DiscordAdminConfig } from './discord-bot/gateway.js';

const SIGNING_KEY_PATTERN = /^0x[0-9a-fA-F]{64}$/;
const SNOWFLAKE_PATTERN = /^\d{17,20}$/;
const MAX_PORT = 65_535;
const DEFAULT_LINK_ALLOWLIST = 'https://docs.cointmu.net/,https://github.com/Cointmu-ORG/';

/** Announcement settings (spec #22, feature #23). */
export interface AnnouncementsConfig {
  /** secp256k1 private key (0x + 64 hex) that signs the feed; a secret. */
  readonly signingKey: string;
  /** https prefixes ending in "/" that announcement links must start with. */
  readonly linkAllowlist: readonly string[];
  /** Port of the feed + push token HTTP server. */
  readonly httpPort: number;
  /** Trust X-Real-IP (set by nginx) for per-client rate limits. */
  readonly isBehindProxy: boolean;
  /** Null in dry-run: the admin bot never connects to Discord then. */
  readonly discord: DiscordAdminConfig | null;
  /** Optional Expo "enhanced security" token; a secret. */
  readonly expoAccessToken: string | null;
  /** ISO 8601 PoS switch time sent in the feed; null leaves the apps on their built-in date. */
  readonly posSwitchAt: string | null;
}

const linkPrefix = z
  .url()
  .refine((url) => url.startsWith('https://') && url.endsWith('/'), 'must be https and end with /');

export const announcementEnvShape = {
  ANNOUNCE_SIGNING_KEY: z
    .string()
    .regex(SIGNING_KEY_PATTERN, 'must be 0x followed by 64 hex characters')
    .optional(),
  ANNOUNCE_LINK_ALLOWLIST: z
    .string()
    .default(DEFAULT_LINK_ALLOWLIST)
    .transform((raw) =>
      raw
        .split(',')
        .map((prefix) => prefix.trim())
        .filter(Boolean),
    )
    .pipe(z.array(linkPrefix).min(1)),
  HTTP_PORT: z.coerce.number().int().min(1).max(MAX_PORT).optional(),
  HTTP_BEHIND_PROXY: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((value) => value === 'true' || value === '1'),
  DISCORD_BOT_TOKEN: z.string().min(1).optional(),
  DISCORD_GUILD_ID: z.string().regex(SNOWFLAKE_PATTERN, 'must be a Discord server id').optional(),
  DISCORD_AUDIT_CHANNEL_ID: z
    .string()
    .regex(SNOWFLAKE_PATTERN, 'must be a Discord channel id')
    .optional(),
  EXPO_ACCESS_TOKEN: z.string().min(1).optional(),
  ANNOUNCE_POS_SWITCH_AT: z.iso
    .datetime({
      offset: true,
      error: 'must be ISO 8601 with a zone, e.g. 2027-01-07T00:00:00+07:00',
    })
    .optional(),
};

type AnnouncementEnv = z.output<z.ZodObject<typeof announcementEnvShape>>;

function resolveDiscord(e: AnnouncementEnv, isDryRun: boolean, issues: string[]) {
  if (isDryRun) return null;
  const { DISCORD_BOT_TOKEN: token, DISCORD_GUILD_ID: guildId } = e;
  const auditChannelId = e.DISCORD_AUDIT_CHANNEL_ID;
  if (!token) issues.push('DISCORD_BOT_TOKEN: required when ANNOUNCE_SIGNING_KEY is set');
  if (!guildId) issues.push('DISCORD_GUILD_ID: required when ANNOUNCE_SIGNING_KEY is set');
  if (!auditChannelId) {
    issues.push('DISCORD_AUDIT_CHANNEL_ID: required when ANNOUNCE_SIGNING_KEY is set');
  }
  return token && guildId && auditChannelId ? { token, guildId, auditChannelId } : null;
}

/**
 * Announcements are on when ANNOUNCE_SIGNING_KEY is set; then HTTP_PORT and (outside dry-run)
 * the Discord settings are required too. Returns the issues instead of throwing so the caller
 * reports them with every other config problem.
 */
export function resolveAnnouncements(
  e: AnnouncementEnv,
  isDryRun: boolean,
): { readonly config: AnnouncementsConfig | null; readonly issues: string[] } {
  const issues: string[] = [];
  if (!e.ANNOUNCE_SIGNING_KEY) {
    if (e.DISCORD_BOT_TOKEN || e.HTTP_PORT) {
      issues.push('ANNOUNCE_SIGNING_KEY: required when DISCORD_BOT_TOKEN or HTTP_PORT is set');
    }
    return { config: null, issues };
  }
  if (!e.HTTP_PORT) issues.push('HTTP_PORT: required when ANNOUNCE_SIGNING_KEY is set');
  const discord = resolveDiscord(e, isDryRun, issues);
  if (issues.length > 0 || !e.HTTP_PORT) return { config: null, issues };
  return {
    config: {
      signingKey: e.ANNOUNCE_SIGNING_KEY,
      linkAllowlist: e.ANNOUNCE_LINK_ALLOWLIST,
      httpPort: e.HTTP_PORT,
      isBehindProxy: e.HTTP_BEHIND_PROXY,
      discord,
      expoAccessToken: e.EXPO_ACCESS_TOKEN ?? null,
      posSwitchAt: e.ANNOUNCE_POS_SWITCH_AT ?? null,
    },
    issues,
  };
}
