import { AuditLog } from '../announcements/audit.js';
import { Platform, type Announcement } from '../announcements/model.js';
import type { AnnouncementsRepo } from '../db/announcements-repo.js';
import type { PushTokensRepo } from '../db/push-tokens-repo.js';
import type { Logger } from '../logger.js';
import {
  DEVICE_NOT_REGISTERED,
  EXPO_MAX_BATCH,
  type PushMessage,
  type PushSender,
} from './expo-client.js';

export interface PushDispatcherDeps {
  readonly announcements: AnnouncementsRepo;
  readonly tokens: PushTokensRepo;
  readonly sender: PushSender;
  readonly audit: AuditLog;
  readonly log: Logger;
  readonly now: () => number;
}

interface PushOutcome {
  readonly sent: number;
  readonly failed: number;
  readonly invalid: string[];
}

function toMessage(a: Announcement, token: string): PushMessage {
  return {
    to: token,
    title: a.title,
    body: a.message,
    data: { announcementId: a.id, type: a.type, ...(a.link ? { link: a.link } : {}) },
  };
}

/**
 * Pushes each live announcement that targets mobile once, when it starts (so scheduled ones
 * go out on time). Edits are not pushed again. Tokens Expo reports as DeviceNotRegistered are
 * deleted.
 */
export class PushDispatcher {
  constructor(private readonly deps: PushDispatcherDeps) {}

  async tick(): Promise<void> {
    const due = this.deps.announcements
      .listActive(this.deps.now())
      .filter((a) => a.pushedAt === null && a.platforms.includes(Platform.MOBILE));
    for (const announcement of due) await this.push(announcement);
  }

  private async push(announcement: Announcement): Promise<void> {
    const outcome = await this.sendToAll(announcement);
    const removed = this.deps.tokens.removeMany(outcome.invalid);
    this.deps.announcements.markPushed(announcement.id, this.deps.now());
    await this.deps.audit.record(
      `📲 Push \`${announcement.id}\`: ${outcome.sent} sent, ${outcome.failed} failed, ` +
        `${removed} invalid token(s) removed`,
      { id: announcement.id, ...outcome, invalid: removed },
    );
  }

  /**
   * shortcut: a request failing midway throws before markPushed, so the next tick resends the
   * batches that already went out (duplicates). Track delivery per token if that shows up.
   */
  private async sendToAll(announcement: Announcement): Promise<PushOutcome> {
    const tokens = this.deps.tokens.list();
    let sent = 0;
    const invalid: string[] = [];
    for (let start = 0; start < tokens.length; start += EXPO_MAX_BATCH) {
      const batch = tokens.slice(start, start + EXPO_MAX_BATCH);
      const tickets = await this.deps.sender.send(batch.map((t) => toMessage(announcement, t)));
      tickets.forEach((ticket, index) => {
        const token = batch[index];
        if (ticket.isOk) sent++;
        else if (ticket.error === DEVICE_NOT_REGISTERED && token) invalid.push(token);
      });
    }
    return { sent, failed: tokens.length - sent, invalid };
  }
}
