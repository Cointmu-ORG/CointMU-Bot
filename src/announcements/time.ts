/** Admins type and read times in WIB; the feed carries ISO 8601 with the +07:00 offset. */

const WIB_OFFSET_MS = 7 * 3_600_000;
const WIB_SUFFIX = '+07:00';
const INPUT_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/;
/** "2026-12-03T10:00:00.000Z" sliced to "2026-12-03T10:00:00". */
const ISO_SECONDS_LENGTH = 19;
const INPUT_LENGTH = 16;

/**
 * Parses "YYYY-MM-DD HH:mm" as WIB (UTC+7) into epoch ms; null when malformed or not a real
 * calendar time (e.g. 2026-02-30).
 */
export function parseWibInput(text: string): number | null {
  const match = INPUT_PATTERN.exec(text.trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  const utcMs = Date.UTC(year, month - 1, day, hour, minute);
  const roundTrip = new Date(utcMs);
  if (roundTrip.getUTCDate() !== day || roundTrip.getUTCHours() !== hour) return null;
  return utcMs - WIB_OFFSET_MS;
}

/** "2026-12-03T10:00:00+07:00". */
export function toWibIso(epochMs: number): string {
  return `${new Date(epochMs + WIB_OFFSET_MS).toISOString().slice(0, ISO_SECONDS_LENGTH)}${WIB_SUFFIX}`;
}

/** "2026-12-03 10:00", the same format parseWibInput reads (used to prefill edit forms). */
export function toWibInput(epochMs: number): string {
  return toWibIso(epochMs).slice(0, INPUT_LENGTH).replace('T', ' ');
}
