import { createAnnouncements, type AnnouncementsModule } from './announcements/setup.js';
import { Collector } from './collector/collector.js';
import { MAX_REORG_DEPTH } from './collector/reorg.js';
import type { Config } from './config.js';
import { createCore, type AppOverrides, type Core } from './core.js';
import { ChainWriter } from './db/chain-writer.js';
import type { BlocksRepo } from './db/blocks-repo.js';
import type { Db } from './db/database.js';
import { isCollectorHealthy } from './health/conditions.js';
import { Heartbeat } from './health/heartbeat.js';
import type { HealthState } from './health/state.js';
import type { Logger } from './logger.js';
import { RetentionJob } from './maintenance/retention.js';
import type { ChainReader } from './rpc/client.js';
import { DiscordSender } from './sender/discord-sender.js';

export type { AppOverrides } from './core.js';

export interface Components {
  readonly log: Logger;
  readonly now: () => number;
  readonly db: Db;
  readonly blocks: BlocksRepo;
  readonly chain: ChainReader;
  readonly health: HealthState;
  readonly collector: Collector;
  readonly discordSender: DiscordSender;
  readonly heartbeat: Heartbeat | null;
  readonly retention: RetentionJob;
  /** Null when announcements are off. */
  readonly announcements: AnnouncementsModule | null;
}

function buildCollector(core: Core): Collector {
  return new Collector({
    chain: core.chain,
    blocks: core.blocks,
    writer: new ChainWriter(core.db, core.blocks, core.config.hashrateWindow),
    health: core.health,
    startBackfill: core.config.startBackfill,
    log: core.log,
    now: core.now,
  });
}

function buildHeartbeat(core: Core): Heartbeat | null {
  if (core.config.heartbeatUrl === null) return null;
  const isHealthy = () => isCollectorHealthy(core.health.snapshot(), core.thresholds, core.now());
  return new Heartbeat(core.config.heartbeatUrl, isHealthy, core.log);
}

function buildRetention(core: Core): RetentionJob {
  return new RetentionJob({
    db: core.db,
    blocks: core.blocks,
    retentionMs: core.config.dataRetentionMs,
    keepRecentBlocks: Math.max(MAX_REORG_DEPTH, core.config.hashrateWindow + 1),
    log: core.log,
    now: core.now,
  });
}

/** Builds every component of the bot without starting anything. */
export function buildComponents(config: Config, overrides: AppOverrides): Components {
  const core = createCore(config, overrides);
  const { log, db, blocks, chain, health, now } = core;
  return {
    log,
    now,
    db,
    blocks,
    chain,
    health,
    collector: buildCollector(core),
    discordSender: new DiscordSender({
      blocks,
      discord: core.discordRepo,
      webhook: core.discordWebhook,
      settings: core.render,
      log,
      now,
    }),
    heartbeat: buildHeartbeat(core),
    retention: buildRetention(core),
    announcements: createAnnouncements(core, overrides),
  };
}
