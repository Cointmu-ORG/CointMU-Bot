import { randomBytes } from 'node:crypto';
import type { AnnouncementsRepo } from '../db/announcements-repo.js';
import type { AuditLog } from './audit.js';
import { AnnouncementStatus, type Announcement } from './model.js';
import type { FeedPublisher } from './publisher.js';
import { toWibInput } from './time.js';
import { validateDraft, type DraftInput } from './validate.js';

const ID_BYTES = 5;

export type ServiceResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly string[] };

export interface AnnouncementServiceDeps {
  readonly repo: AnnouncementsRepo;
  readonly publisher: FeedPublisher;
  readonly audit: AuditLog;
  /** Link prefixes from ANNOUNCE_LINK_ALLOWLIST. */
  readonly linkAllowlist: readonly string[];
  readonly now: () => number;
}

const fail = (error: string): ServiceResult<never> => ({ ok: false, errors: [error] });
const notFound = (id: string) => fail(`announcement \`${id}\` not found`);

function describe(a: Announcement): string {
  return `\`${a.id}\` [${a.type}] "${a.title}" (${toWibInput(a.startAt)} → ${toWibInput(a.endAt)} WIB)`;
}

/**
 * Create, edit, publish, discard and withdraw announcements. Every change is audited, and any
 * change to a published announcement re-signs the feed right away.
 */
export class AnnouncementService {
  constructor(private readonly deps: AnnouncementServiceDeps) {}

  get(id: string): Announcement | null {
    return this.deps.repo.get(id);
  }

  listOpen(): Announcement[] {
    return this.deps.repo.listOpen(this.deps.now());
  }

  async createDraft(input: DraftInput, adminId: string): Promise<ServiceResult<Announcement>> {
    const now = this.deps.now();
    const result = validateDraft(input, now, this.deps.linkAllowlist);
    if (!result.ok) return result;
    const id = randomBytes(ID_BYTES).toString('hex');
    this.deps.repo.createDraft(id, result.draft, adminId, now);
    return await this.done(id, adminId, 'created draft');
  }

  async update(
    id: string,
    input: DraftInput,
    adminId: string,
  ): Promise<ServiceResult<Announcement>> {
    const now = this.deps.now();
    const result = validateDraft(input, now, this.deps.linkAllowlist);
    if (!result.ok) return result;
    if (!this.deps.repo.update(id, result.draft, now)) return notFound(id);
    const updated = await this.done(id, adminId, 'edited');
    if (updated.ok && updated.value.status === AnnouncementStatus.PUBLISHED) {
      await this.deps.publisher.refresh();
    }
    return updated;
  }

  async publish(id: string, adminId: string): Promise<ServiceResult<Announcement>> {
    if (!this.deps.repo.publish(id, this.deps.now())) return fail(`\`${id}\` is not a draft`);
    await this.deps.publisher.refresh();
    return this.done(id, adminId, 'published');
  }

  async withdraw(id: string, adminId: string): Promise<ServiceResult<Announcement>> {
    if (!this.deps.repo.withdraw(id, this.deps.now())) return fail(`\`${id}\` is not published`);
    await this.deps.publisher.refresh();
    return this.done(id, adminId, 'withdrew');
  }

  async discard(id: string, adminId: string): Promise<ServiceResult<null>> {
    const draft = this.deps.repo.get(id);
    if (!draft || !this.deps.repo.discardDraft(id)) return fail(`\`${id}\` is not a draft`);
    await this.deps.audit.record(`🗑️ <@${adminId}> discarded draft ${describe(draft)}`, { id });
    return { ok: true, value: null };
  }

  private async done(
    id: string,
    adminId: string,
    action: string,
  ): Promise<ServiceResult<Announcement>> {
    const announcement = this.deps.repo.get(id);
    if (!announcement) return notFound(id);
    await this.deps.audit.record(`📝 <@${adminId}> ${action} ${describe(announcement)}`, {
      id,
      action,
      adminId,
    });
    return { ok: true, value: announcement };
  }
}
