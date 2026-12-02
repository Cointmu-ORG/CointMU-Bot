import {
  ANNOUNCEMENT_TYPES,
  PLATFORMS,
  type AnnouncementType,
  type Platform,
} from '../announcements/model.js';

/** Every component of this module carries a custom id starting with this prefix. */
const PREFIX = 'ann';
const SEPARATOR = ':';
const PLATFORM_JOINER = '+';
const ID_PATTERN = /^[0-9a-f]{10}$/;
/** type, platforms, dismissible flag, minVersion, maxVersion. */
const CREATE_PART_COUNT = 5;

export const ButtonAction = {
  PUBLISH: 'publish',
  EDIT: 'edit',
  DISCARD: 'discard',
  WITHDRAW: 'withdraw',
  WITHDRAW_CONFIRM: 'withdraw-yes',
  SHOW: 'show',
} as const;
export type ButtonAction = (typeof ButtonAction)[keyof typeof ButtonAction];
const BUTTON_ACTIONS: readonly string[] = Object.values(ButtonAction);

const ModalAction = { CREATE: 'create', SAVE: 'save' } as const;

/** The /announce new options, carried through the form's custom id until it is submitted. */
export interface NewOptions {
  readonly type: AnnouncementType;
  readonly platforms: readonly Platform[];
  readonly isDismissible: boolean;
  readonly minVersion: string | null;
  readonly maxVersion: string | null;
}

export type ParsedCustomId =
  | { readonly kind: 'button'; readonly action: ButtonAction; readonly id: string }
  | { readonly kind: 'create'; readonly options: NewOptions }
  | { readonly kind: 'save'; readonly id: string };

export const joinPlatforms = (platforms: readonly Platform[]): string =>
  platforms.join(PLATFORM_JOINER);

export const buttonId = (action: ButtonAction, id: string): string =>
  [PREFIX, action, id].join(SEPARATOR);

export const saveModalId = (id: string): string => [PREFIX, ModalAction.SAVE, id].join(SEPARATOR);

/** Fits Discord's 100-char custom id limit: versions are capped at 20 chars by the command. */
export function createModalId(o: NewOptions): string {
  const flags = o.isDismissible ? '1' : '0';
  const parts = [o.type, joinPlatforms(o.platforms), flags, o.minVersion ?? '', o.maxVersion ?? ''];
  return [PREFIX, ModalAction.CREATE, ...parts].join(SEPARATOR);
}

export function parsePlatforms(text: string): Platform[] | null {
  const parts = text.split(PLATFORM_JOINER);
  return parts.every((p): p is Platform => (PLATFORMS as readonly string[]).includes(p))
    ? parts
    : null;
}

function parseCreate(parts: readonly string[]): ParsedCustomId | null {
  const [type, platformText, flags, minVersion, maxVersion] = parts;
  const platforms = parsePlatforms(platformText ?? '');
  const isType = (ANNOUNCEMENT_TYPES as readonly string[]).includes(type ?? '');
  if (!isType || !platforms || parts.length !== CREATE_PART_COUNT) return null;
  return {
    kind: 'create',
    options: {
      type: type as AnnouncementType,
      platforms,
      isDismissible: flags === '1',
      minVersion: minVersion || null,
      maxVersion: maxVersion || null,
    },
  };
}

/**
 * Parses a custom id of this module; null for anything else or anything malformed. Contents are
 * never trusted beyond their shape: the service re-validates every value and re-reads the DB.
 */
export function parseCustomId(customId: string): ParsedCustomId | null {
  const [prefix, action, ...rest] = customId.split(SEPARATOR);
  if (prefix !== PREFIX || action === undefined) return null;
  if (action === ModalAction.CREATE) return parseCreate(rest);
  const [id] = rest;
  if (rest.length !== 1 || !id || !ID_PATTERN.test(id)) return null;
  if (action === ModalAction.SAVE) return { kind: 'save', id };
  return BUTTON_ACTIONS.includes(action)
    ? { kind: 'button', action: action as ButtonAction, id }
    : null;
}
