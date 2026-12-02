import {
  AnnouncementStatus,
  type Announcement,
  type AnnouncementDraft,
  type AnnouncementType,
  type Platform,
} from '../announcements/model.js';
import type { Db } from './database.js';

const PLATFORM_SEPARATOR = ',';
/** Newest first; enough for a Discord list reply. */
const LIST_LIMIT = 25;

interface AnnouncementRow {
  id: string;
  type: AnnouncementType;
  title: string;
  message: string;
  platforms: string;
  min_version: string | null;
  max_version: string | null;
  start_at: number;
  end_at: number;
  link: string | null;
  is_dismissible: number;
  status: AnnouncementStatus;
  created_by: string;
  pushed_at: number | null;
  updated_at: number;
}

const COLUMNS = `id, type, title, message, platforms, min_version, max_version, start_at, end_at,
  link, is_dismissible, status, created_by, pushed_at, updated_at`;

function toAnnouncement(row: AnnouncementRow): Announcement {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    message: row.message,
    platforms: row.platforms.split(PLATFORM_SEPARATOR) as Platform[],
    minVersion: row.min_version,
    maxVersion: row.max_version,
    startAt: row.start_at,
    endAt: row.end_at,
    link: row.link,
    isDismissible: row.is_dismissible === 1,
    status: row.status,
    createdBy: row.created_by,
    pushedAt: row.pushed_at,
    updatedAt: row.updated_at,
  };
}

function draftParams(draft: AnnouncementDraft) {
  return {
    type: draft.type,
    title: draft.title,
    message: draft.message,
    platforms: draft.platforms.join(PLATFORM_SEPARATOR),
    minVersion: draft.minVersion,
    maxVersion: draft.maxVersion,
    startAt: draft.startAt,
    endAt: draft.endAt,
    link: draft.link,
    isDismissible: draft.isDismissible ? 1 : 0,
  };
}

/** Announcements table. Status changes only move forward: draft → published → withdrawn. */
export class AnnouncementsRepo {
  private readonly insertStmt;
  private readonly updateStmt;
  private readonly setStatusStmt;
  private readonly deleteDraftStmt;
  private readonly getStmt;
  private readonly listOpenStmt;
  private readonly listActiveStmt;
  private readonly markPushedStmt;

  constructor(db: Db) {
    this.insertStmt = db.prepare(
      `INSERT INTO announcements (id, type, title, message, platforms, min_version, max_version,
         start_at, end_at, link, is_dismissible, status, created_by, created_at, updated_at)
       VALUES (@id, @type, @title, @message, @platforms, @minVersion, @maxVersion, @startAt,
         @endAt, @link, @isDismissible, '${AnnouncementStatus.DRAFT}', @createdBy, @now, @now)`,
    );
    this.updateStmt = db.prepare(
      `UPDATE announcements SET type = @type, title = @title, message = @message,
         platforms = @platforms, min_version = @minVersion, max_version = @maxVersion,
         start_at = @startAt, end_at = @endAt, link = @link, is_dismissible = @isDismissible,
         updated_at = @now
       WHERE id = @id AND status != '${AnnouncementStatus.WITHDRAWN}'`,
    );
    this.setStatusStmt = db.prepare(
      `UPDATE announcements SET status = @to, updated_at = @now WHERE id = @id AND status = @from`,
    );
    this.deleteDraftStmt = db.prepare(
      `DELETE FROM announcements WHERE id = ? AND status = '${AnnouncementStatus.DRAFT}'`,
    );
    this.getStmt = db.prepare<[string], AnnouncementRow>(
      `SELECT ${COLUMNS} FROM announcements WHERE id = ?`,
    );
    this.listOpenStmt = db.prepare<[number], AnnouncementRow>(
      `SELECT ${COLUMNS} FROM announcements
       WHERE status != '${AnnouncementStatus.WITHDRAWN}' AND end_at > ?
       ORDER BY start_at DESC LIMIT ${LIST_LIMIT}`,
    );
    this.listActiveStmt = db.prepare<{ now: number }, AnnouncementRow>(
      `SELECT ${COLUMNS} FROM announcements
       WHERE status = '${AnnouncementStatus.PUBLISHED}' AND start_at <= @now AND end_at > @now
       ORDER BY start_at ASC, id ASC`,
    );
    this.markPushedStmt = db.prepare(
      'UPDATE announcements SET pushed_at = @now, updated_at = @now WHERE id = @id',
    );
  }

  createDraft(id: string, draft: AnnouncementDraft, createdBy: string, now: number): void {
    this.insertStmt.run({ id, ...draftParams(draft), createdBy, now });
  }

  /** False when the announcement does not exist or was withdrawn. */
  update(id: string, draft: AnnouncementDraft, now: number): boolean {
    return this.updateStmt.run({ id, ...draftParams(draft), now }).changes === 1;
  }

  /** False unless it was a draft (so a double click publishes once). */
  publish(id: string, now: number): boolean {
    const params = { id, now, from: AnnouncementStatus.DRAFT, to: AnnouncementStatus.PUBLISHED };
    return this.setStatusStmt.run(params).changes === 1;
  }

  /** False unless it was published. */
  withdraw(id: string, now: number): boolean {
    const params = {
      id,
      now,
      from: AnnouncementStatus.PUBLISHED,
      to: AnnouncementStatus.WITHDRAWN,
    };
    return this.setStatusStmt.run(params).changes === 1;
  }

  /** False unless it was a draft: published ones are withdrawn instead, to keep the audit trail. */
  discardDraft(id: string): boolean {
    return this.deleteDraftStmt.run(id).changes === 1;
  }

  get(id: string): Announcement | null {
    const row = this.getStmt.get(id);
    return row ? toAnnouncement(row) : null;
  }

  /** Drafts and published announcements that have not ended, newest start first. */
  listOpen(now: number): Announcement[] {
    return this.listOpenStmt.all(now).map(toAnnouncement);
  }

  /** Published and inside [startAt, endAt): exactly what the feed carries. */
  listActive(now: number): Announcement[] {
    return this.listActiveStmt.all({ now }).map(toAnnouncement);
  }

  markPushed(id: string, now: number): void {
    this.markPushedStmt.run({ id, now });
  }
}
