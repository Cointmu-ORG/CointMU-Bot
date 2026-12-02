/** Announcement feed model shared by every client (spec: Cointmu-ORG/CointMU-Bot#22). */

export const AnnouncementType = {
  INFO: 'info',
  UPDATE: 'update',
  MAINTENANCE: 'maintenance',
  WARNING: 'warning',
} as const;
export type AnnouncementType = (typeof AnnouncementType)[keyof typeof AnnouncementType];
export const ANNOUNCEMENT_TYPES = Object.values(AnnouncementType);

export const Platform = {
  DESKTOP: 'desktop',
  MOBILE: 'mobile',
  CLI: 'cli',
} as const;
export type Platform = (typeof Platform)[keyof typeof Platform];
export const PLATFORMS = Object.values(Platform);

/**
 * draft: created, not visible to clients. published: in the feed between startAt and endAt.
 * withdrawn: taken back by an admin; never shown again.
 */
export const AnnouncementStatus = {
  DRAFT: 'draft',
  PUBLISHED: 'published',
  WITHDRAWN: 'withdrawn',
} as const;
export type AnnouncementStatus = (typeof AnnouncementStatus)[keyof typeof AnnouncementStatus];

/** Spec colors per type (blue, green, orange, red), as Discord embed colors. */
export const TYPE_COLORS: Readonly<Record<AnnouncementType, number>> = {
  info: 0x3b82f6,
  update: 0x22c55e,
  maintenance: 0xf59e0b,
  warning: 0xef4444,
};

/** The fields an admin fills in; everything clients receive comes from these. */
export interface AnnouncementDraft {
  readonly type: AnnouncementType;
  readonly title: string;
  readonly message: string;
  readonly platforms: readonly Platform[];
  readonly minVersion: string | null;
  readonly maxVersion: string | null;
  /** Epoch milliseconds. */
  readonly startAt: number;
  /** Epoch milliseconds, after startAt. */
  readonly endAt: number;
  readonly link: string | null;
  /** Always false for warnings. */
  readonly isDismissible: boolean;
}

export interface Announcement extends AnnouncementDraft {
  readonly id: string;
  readonly status: AnnouncementStatus;
  /** Discord user id of the admin who created it. */
  readonly createdBy: string;
  /** When the Expo push went out; null while not (yet) pushed. */
  readonly pushedAt: number | null;
  readonly updatedAt: number;
}
