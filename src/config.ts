import { z } from 'zod';
import {
  announcementEnvShape,
  resolveAnnouncements,
  type AnnouncementsConfig,
} from './config-announcements.js';
import { LOG_LEVELS, type LogLevel } from './logger.js';

export type { AnnouncementsConfig } from './config-announcements.js';

const DEFAULT_DB_PATH = './data/bot.db';
const DEFAULT_DRY_RUN_DB_PATH = './data/dry-run.db';
const COINTMU_CHAIN_ID = 1912;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = 86_400_000;

const DISCORD_WEBHOOK_PATTERN =
  /^https:\/\/(discord\.com|discordapp\.com)\/api(\/v\d+)?\/webhooks\/\d+\/[\w-]+$/;

const int = (fallback: number, min: number) => z.coerce.number().int().min(min).default(fallback);
const decimal = (fallback: number) => z.coerce.number().min(0).default(fallback);

const envSchema = z.object({
  RPC_URL: z.url({ error: 'required, e.g. http://<GETH_HOST>:<PORT>' }),
  RPC_TIMEOUT_MS: int(5_000, 100),
  EXPECTED_CHAIN_ID: int(COINTMU_CHAIN_ID, 1),
  POLL_INTERVAL_MS: int(1_000, 100),
  SEND_INTERVAL_MS: int(10_000, 100),
  CONFIRMATIONS: int(6, 1),
  HASHRATE_WINDOW: int(20, 1),
  START_BACKFILL: int(50, 0),
  STALL_MINUTES: decimal(5),
  RPC_FAIL_THRESHOLD: int(10, 1),
  HEARTBEAT_URL: z.url().optional(),
  DISCORD_WEBHOOK_BLOCK_UPDATE: z
    .string()
    .regex(DISCORD_WEBHOOK_PATTERN, 'must be https://discord.com/api/webhooks/<id>/<token>')
    .optional(),
  DB_PATH: z.string().min(1).optional(),
  DRY_RUN: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((value) => value === 'true' || value === '1'),
  DATA_RETENTION_DAYS: int(30, 1),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  ...announcementEnvShape,
});

export interface Config {
  readonly rpcUrl: string;
  readonly rpcTimeoutMs: number;
  readonly expectedChainId: number;
  readonly pollIntervalMs: number;
  readonly sendIntervalMs: number;
  readonly confirmations: number;
  readonly hashrateWindow: number;
  readonly startBackfill: number;
  /** The heartbeat stops after this long without a new head; 0 = never (e.g. maintenance). */
  readonly stallMs: number;
  /** The heartbeat stops after this many consecutive failed polls. */
  readonly rpcFailThreshold: number;
  readonly heartbeatUrl: string | null;
  /**
   * Discord #block-update webhook, a secret (anyone holding it can post). Required except in
   * dry-run, which never posts: it prints the payloads, and this may then be null.
   */
  readonly discordWebhookUrl: string | null;
  readonly dbPath: string;
  readonly isDryRun: boolean;
  readonly dataRetentionMs: number;
  readonly logLevel: LogLevel;
  /** Null when announcements are off (ANNOUNCE_SIGNING_KEY unset). */
  readonly announcements: AnnouncementsConfig | null;
}

export class ConfigError extends Error {
  constructor(readonly issues: readonly string[]) {
    super(`invalid configuration:\n  - ${issues.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

/** Treats `KEY=` lines in .env as unset so defaults apply. */
function dropEmptyValues(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter((entry): entry is [string, string] => Boolean(entry[1]?.trim())),
  );
}

type ParsedEnv = z.infer<typeof envSchema>;

/** The webhook is the bot's output, so it is required unless dry-run prints instead. */
function resolveDiscordWebhook(e: ParsedEnv): string | null {
  if (e.DRY_RUN) return e.DISCORD_WEBHOOK_BLOCK_UPDATE ?? null;
  if (!e.DISCORD_WEBHOOK_BLOCK_UPDATE) {
    throw new ConfigError(['DISCORD_WEBHOOK_BLOCK_UPDATE: required unless DRY_RUN=true']);
  }
  return e.DISCORD_WEBHOOK_BLOCK_UPDATE;
}

/** Parses and validates the environment once at startup; throws ConfigError listing every problem. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = envSchema.safeParse(dropEmptyValues(env));
  if (!parsed.success) {
    throw new ConfigError(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  }
  const e = parsed.data;
  const announcements = resolveAnnouncements(e, e.DRY_RUN);
  if (announcements.issues.length > 0) throw new ConfigError(announcements.issues);
  return {
    rpcUrl: e.RPC_URL,
    rpcTimeoutMs: e.RPC_TIMEOUT_MS,
    expectedChainId: e.EXPECTED_CHAIN_ID,
    pollIntervalMs: e.POLL_INTERVAL_MS,
    sendIntervalMs: e.SEND_INTERVAL_MS,
    confirmations: e.CONFIRMATIONS,
    hashrateWindow: e.HASHRATE_WINDOW,
    startBackfill: e.START_BACKFILL,
    stallMs: e.STALL_MINUTES * MS_PER_MINUTE,
    rpcFailThreshold: e.RPC_FAIL_THRESHOLD,
    heartbeatUrl: e.HEARTBEAT_URL ?? null,
    discordWebhookUrl: resolveDiscordWebhook(e),
    dbPath: e.DB_PATH ?? (e.DRY_RUN ? DEFAULT_DRY_RUN_DB_PATH : DEFAULT_DB_PATH),
    isDryRun: e.DRY_RUN,
    dataRetentionMs: e.DATA_RETENTION_DAYS * MS_PER_DAY,
    logLevel: e.LOG_LEVEL,
    announcements: announcements.config,
  };
}
