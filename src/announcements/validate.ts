import { z } from 'zod';
import {
  ANNOUNCEMENT_TYPES,
  AnnouncementType,
  PLATFORMS,
  type AnnouncementDraft,
} from './model.js';

export const TITLE_MAX_LENGTH = 100;
export const MESSAGE_MAX_LENGTH = 1000;
export const LINK_MAX_LENGTH = 500;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;

/** Raw values from the Discord form and command options, before any check. */
export interface DraftInput {
  readonly type: string;
  readonly title: string;
  readonly message: string;
  readonly platforms: readonly string[];
  readonly minVersion: string | null;
  readonly maxVersion: string | null;
  readonly startAt: number | null;
  readonly endAt: number | null;
  readonly link: string | null;
  readonly isDismissible: boolean;
}

export type DraftResult =
  | { readonly ok: true; readonly draft: AnnouncementDraft }
  | { readonly ok: false; readonly errors: readonly string[] };

/**
 * True when `link` is https and starts with one of the allowlisted prefixes. Prefixes end with
 * "/" (enforced in config) and the URL is normalized first, so "docs.example.net.evil.com" and
 * "/org/../other" cannot slip past a prefix.
 */
export function isAllowedLink(link: string, allowlist: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  return allowlist.some((prefix) => url.href.startsWith(prefix));
}

function compareSemver(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let i = 0; i < left.length; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

const version = z.string().regex(SEMVER_PATTERN, 'must look like 1.2.3').nullable();

/** Built per call because the link allowlist comes from config. */
const draftSchema = (linkAllowlist: readonly string[]) =>
  z.object({
    type: z.enum(ANNOUNCEMENT_TYPES),
    title: z.string().trim().min(1).max(TITLE_MAX_LENGTH),
    message: z.string().trim().min(1).max(MESSAGE_MAX_LENGTH),
    platforms: z.array(z.enum(PLATFORMS)).min(1),
    minVersion: version,
    maxVersion: version,
    startAt: z.number({ error: 'must be YYYY-MM-DD HH:mm (WIB)' }),
    endAt: z.number({ error: 'must be YYYY-MM-DD HH:mm (WIB)' }),
    link: z
      .string()
      .max(LINK_MAX_LENGTH)
      .refine(
        (link) => isAllowedLink(link, linkAllowlist),
        `must be https and start with one of: ${linkAllowlist.join(', ')}`,
      )
      .nullable(),
    isDismissible: z.boolean(),
  });

function crossFieldErrors(draft: AnnouncementDraft, now: number): string[] {
  const errors: string[] = [];
  if (draft.endAt <= draft.startAt) errors.push('end: must be after start');
  if (draft.endAt <= now) errors.push('end: must be in the future');
  if (
    draft.minVersion &&
    draft.maxVersion &&
    compareSemver(draft.minVersion, draft.maxVersion) > 0
  ) {
    errors.push('minVersion: must not be above maxVersion');
  }
  return errors;
}

/** Validates an admin's input; warnings are forced non-dismissible, and an empty link is none. */
export function validateDraft(
  input: DraftInput,
  now: number,
  linkAllowlist: readonly string[],
): DraftResult {
  const parsed = draftSchema(linkAllowlist).safeParse({
    ...input,
    link: input.link?.trim() || null,
  });
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
    };
  }
  const draft: AnnouncementDraft = {
    ...parsed.data,
    platforms: PLATFORMS.filter((p) => parsed.data.platforms.includes(p)),
    isDismissible: parsed.data.type !== AnnouncementType.WARNING && parsed.data.isDismissible,
  };
  const errors = crossFieldErrors(draft, now);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, draft };
}
