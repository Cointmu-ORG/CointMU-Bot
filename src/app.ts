import { FEED_TICK_INTERVAL_MS } from './announcements/publisher.js';
import type { Config } from './config.js';
import { HEARTBEAT_INTERVAL_MS } from './health/heartbeat.js';
import { RETENTION_INTERVAL_MS } from './maintenance/retention.js';
import { waitForExpectedChain } from './rpc/verify.js';
import { startLoop, type Loop } from './scheduler.js';
import { buildComponents, type AppOverrides, type Components } from './wiring.js';

export type { AppOverrides, Components } from './wiring.js';

export interface App {
  readonly components: Components;
  /**
   * Starts the announcements module (if on); then verifies the chain id (retrying until the
   * node answers, counting each failure as a poll failure) and starts the chain loops.
   */
  start(signal: AbortSignal): Promise<void>;
  /** Stops loops (waiting for in-flight work), then closes the RPC and the DB. */
  stop(): Promise<void>;
}

/** Loops that do not touch the chain: they run even while the node is still unreachable. */
function startEarlyLoops(c: Components): Loop[] {
  if (!c.announcements) return [];
  const { publisher, dispatcher } = c.announcements;
  return [
    startLoop('announcement-feed', FEED_TICK_INTERVAL_MS, () => publisher.tick(), c.log),
    startLoop('announcement-push', FEED_TICK_INTERVAL_MS, () => dispatcher.tick(), c.log),
  ];
}

/** Loops that read the chain: started only once the node reported the expected chain id. */
function startChainLoops(c: Components, config: Config): Loop[] {
  const { log, heartbeat } = c;
  const loops = [
    startLoop('collector', config.pollIntervalMs, () => c.collector.tick(), log),
    startLoop('discord-sender', config.sendIntervalMs, () => c.discordSender.tick(), log),
    startLoop('retention', RETENTION_INTERVAL_MS, () => c.retention.tick(), log),
  ];
  if (heartbeat) {
    loops.push(startLoop('heartbeat', HEARTBEAT_INTERVAL_MS, () => heartbeat.tick(), log));
  }
  return loops;
}

export function createApp(config: Config, overrides: AppOverrides = {}): App {
  const components = buildComponents(config, overrides);
  const loops: Loop[] = [];
  return {
    components,
    async start(signal) {
      // Announcements do not need the node: serve the feed even while it is down.
      await components.announcements?.start();
      loops.push(...startEarlyLoops(components));
      await waitForExpectedChain(components.chain, {
        expectedChainId: config.expectedChainId,
        log: components.log,
        signal,
        onUnreachable: (error) => components.health.recordPollFailure(error, components.now()),
      });
      loops.push(...startChainLoops(components, config));
    },
    async stop() {
      await Promise.all(loops.map((loop) => loop.stop()));
      await components.announcements?.stop();
      components.chain.close();
      components.db.close();
    },
  };
}
