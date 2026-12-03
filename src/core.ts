import type { Config } from './config.js';
import { BlocksRepo } from './db/blocks-repo.js';
import { openDatabase, type Db } from './db/database.js';
import { DiscordRepo } from './db/discord-repo.js';
import { SamplesRepo } from './db/samples-repo.js';
import { DryRunDiscord } from './discord/dry-run.js';
import { HttpDiscordWebhook } from './discord/http-client.js';
import type { DiscordWebhook } from './discord/types.js';
import type { HealthThresholds } from './health/conditions.js';
import { HealthState } from './health/state.js';
import { createLogger, type Logger } from './logger.js';
import type { RenderSettings } from './render/card.js';
import {
  createChainReader,
  createEthersTransport,
  type ChainReader,
  type RpcTransport,
} from './rpc/client.js';

/** Injection points for tests; production uses the defaults. */
export interface AppOverrides {
  readonly log?: Logger;
  readonly now?: () => number;
  readonly transport?: RpcTransport;
  readonly dryRunPrint?: (text: string) => void;
  readonly expoPushUrl?: string;
}

/** Shared infrastructure every component is built from. */
export interface Core {
  readonly config: Config;
  readonly log: Logger;
  readonly now: () => number;
  readonly db: Db;
  readonly blocks: BlocksRepo;
  readonly health: HealthState;
  readonly chain: ChainReader;
  readonly discordWebhook: DiscordWebhook;
  readonly discordRepo: DiscordRepo;
  readonly render: RenderSettings;
  readonly thresholds: HealthThresholds;
}

/** Dry-run prints the payloads; otherwise loadConfig guarantees a webhook URL. */
function createDiscordWebhook(config: Config, overrides: AppOverrides): DiscordWebhook {
  if (config.isDryRun || config.discordWebhookUrl === null) {
    return new DryRunDiscord(overrides.dryRunPrint);
  }
  return new HttpDiscordWebhook(config.discordWebhookUrl);
}

export function createCore(config: Config, overrides: AppOverrides): Core {
  const now = overrides.now ?? Date.now;
  const log = overrides.log ?? createLogger(config.logLevel);
  const db = openDatabase(config.dbPath);
  const transport =
    overrides.transport ??
    createEthersTransport({
      url: config.rpcUrl,
      timeoutMs: config.rpcTimeoutMs,
      chainId: config.expectedChainId,
    });
  return {
    config,
    log,
    now,
    db,
    blocks: new BlocksRepo(db),
    health: new HealthState(new SamplesRepo(db), now()),
    chain: createChainReader(transport),
    discordWebhook: createDiscordWebhook(config, overrides),
    discordRepo: new DiscordRepo(db),
    render: { confirmations: config.confirmations, hashrateWindow: config.hashrateWindow },
    thresholds: { rpcFailThreshold: config.rpcFailThreshold, stallMs: config.stallMs },
  };
}
