import { Wallet } from 'ethers';
import type { AnnouncementsConfig } from '../config.js';
import type { Core } from '../core.js';
import { AnnouncementsRepo } from '../db/announcements-repo.js';
import { PushTokensRepo } from '../db/push-tokens-repo.js';
import { DiscordAdminBot } from '../discord-bot/gateway.js';
import { AnnouncementInteractions } from '../discord-bot/handlers.js';
import { WindowRateLimiter } from '../http/rate-limit.js';
import { startHttpServer, type RunningHttpServer } from '../http/server.js';
import { DryRunExpoPush, HttpExpoPush, type PushSender } from '../push/expo-client.js';
import { PushDispatcher } from '../push/dispatcher.js';
import { AuditLog } from './audit.js';
import { FeedPublisher } from './publisher.js';
import { AnnouncementService } from './service.js';

/** The container listens on every interface; compose publishes it on the host's loopback only. */
const HTTP_HOST = '0.0.0.0';
/** A mobile install registers its token once per launch; this leaves plenty of room. */
const TOKEN_REQUESTS_PER_WINDOW = 10;
const TOKEN_WINDOW_MS = 60_000;

export interface AnnouncementsOverrides {
  readonly expoPushUrl?: string;
  readonly dryRunPrint?: (text: string) => void;
}

/** Feed, push and Discord admin, built together; null when announcements are off. */
export interface AnnouncementsModule {
  readonly publisher: FeedPublisher;
  readonly dispatcher: PushDispatcher;
  readonly service: AnnouncementService;
  readonly interactions: AnnouncementInteractions;
  /** Bound port once started (tests listen on port 0). */
  httpPort(): number | null;
  /** Signs the first feed, then serves HTTP; the Discord login runs in the background. */
  start(): Promise<void>;
  stop(): Promise<void>;
}

function createPushSender(
  config: AnnouncementsConfig,
  core: Core,
  o: AnnouncementsOverrides,
): PushSender {
  if (core.config.isDryRun) {
    return new DryRunExpoPush(o.dryRunPrint ?? ((text) => process.stdout.write(text)));
  }
  return new HttpExpoPush(config.expoAccessToken, o.expoPushUrl);
}

export function createAnnouncements(
  core: Core,
  overrides: AnnouncementsOverrides,
): AnnouncementsModule | null {
  const config = core.config.announcements;
  if (!config) return null;
  const { log, now, db } = core;
  const repo = new AnnouncementsRepo(db);
  const tokens = new PushTokensRepo(db);
  const bot = config.discord ? new DiscordAdminBot(config.discord, log) : null;
  const audit = new AuditLog(bot, log);
  const publisher = new FeedPublisher({
    repo,
    signer: new Wallet(config.signingKey),
    log,
    now,
    posSwitchAt: config.posSwitchAt,
  });
  const service = new AnnouncementService({
    repo,
    publisher,
    audit,
    linkAllowlist: config.linkAllowlist,
    now,
  });
  const interactions = new AnnouncementInteractions(service, now);
  const sender = createPushSender(config, core, overrides);
  const dispatcher = new PushDispatcher({ announcements: repo, tokens, sender, audit, log, now });
  let server: RunningHttpServer | null = null;

  return {
    publisher,
    dispatcher,
    service,
    interactions,
    httpPort: () => server?.port ?? null,
    async start() {
      await publisher.refresh();
      server = await startHttpServer(config.httpPort, HTTP_HOST, {
        feed: () => publisher.current(),
        tokens,
        limiter: new WindowRateLimiter(TOKEN_REQUESTS_PER_WINDOW, TOKEN_WINDOW_MS),
        isBehindProxy: config.isBehindProxy,
        log,
        now,
      });
      log.info('announcement feed served', { port: server.port, signer: publisher.signerAddress });
      bot?.start(interactions).catch((error: unknown) => {
        log.error('discord admin bot failed to start', { error });
      });
    },
    async stop() {
      await server?.close();
      await bot?.stop();
    },
  };
}
