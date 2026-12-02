import {
  ButtonStyle,
  ComponentType,
  TextInputStyle,
  type APIActionRowComponent,
  type APIButtonComponent,
  type APIEmbed,
  type APIModalInteractionResponseCallbackData,
} from 'discord.js';
import {
  AnnouncementStatus,
  TYPE_COLORS,
  type Announcement,
  type AnnouncementType,
} from '../announcements/model.js';
import { toWibInput } from '../announcements/time.js';
import {
  LINK_MAX_LENGTH,
  MESSAGE_MAX_LENGTH,
  TITLE_MAX_LENGTH,
} from '../announcements/validate.js';
import { ButtonAction, buttonId, joinPlatforms } from './custom-id.js';

export const FieldId = {
  TITLE: 'title',
  MESSAGE: 'message',
  START: 'start',
  END: 'end',
  LINK: 'link',
} as const;

const TIME_PLACEHOLDER = 'YYYY-MM-DD HH:mm (WIB), e.g. 2026-12-03 10:00';
const TIME_INPUT_LENGTH = 16;
const NONE = '—';

const TYPE_EMOJI: Readonly<Record<AnnouncementType, string>> = {
  info: 'ℹ️',
  update: '🆕',
  maintenance: '🛠️',
  warning: '⚠️',
};

/** One ephemeral message: text, embeds and button rows. */
export interface View {
  readonly content?: string;
  readonly embeds?: APIEmbed[];
  readonly components?: APIActionRowComponent<APIButtonComponent>[];
}

type Phase = 'draft' | 'scheduled' | 'live' | 'ended' | 'withdrawn';

function phaseOf(a: Announcement, now: number): Phase {
  if (a.status === AnnouncementStatus.DRAFT) return 'draft';
  if (a.status === AnnouncementStatus.WITHDRAWN) return 'withdrawn';
  if (now < a.startAt) return 'scheduled';
  return now < a.endAt ? 'live' : 'ended';
}

type CustomIdStyle =
  ButtonStyle.Primary | ButtonStyle.Secondary | ButtonStyle.Success | ButtonStyle.Danger;

const button = (
  label: string,
  style: CustomIdStyle,
  action: ButtonAction,
  id: string,
): APIButtonComponent => ({
  type: ComponentType.Button,
  style,
  label,
  custom_id: buttonId(action, id),
});

function buttonsFor(a: Announcement): APIActionRowComponent<APIButtonComponent>[] {
  const draftButtons = [
    button('Publish', ButtonStyle.Success, ButtonAction.PUBLISH, a.id),
    button('Edit', ButtonStyle.Secondary, ButtonAction.EDIT, a.id),
    button('Discard', ButtonStyle.Danger, ButtonAction.DISCARD, a.id),
  ];
  const publishedButtons = [
    button('Edit', ButtonStyle.Secondary, ButtonAction.EDIT, a.id),
    button('Withdraw', ButtonStyle.Danger, ButtonAction.WITHDRAW, a.id),
  ];
  const byStatus = {
    [AnnouncementStatus.DRAFT]: draftButtons,
    [AnnouncementStatus.PUBLISHED]: publishedButtons,
    [AnnouncementStatus.WITHDRAWN]: [],
  };
  const buttons = byStatus[a.status];
  return buttons.length > 0 ? [{ type: ComponentType.ActionRow, components: buttons }] : [];
}

export function previewEmbed(a: Announcement, now: number): APIEmbed {
  const versions = `${a.minVersion ?? 'any'} – ${a.maxVersion ?? 'any'}`;
  return {
    title: `${TYPE_EMOJI[a.type]} ${a.title}`,
    description: a.message,
    color: TYPE_COLORS[a.type],
    fields: [
      { name: 'ID', value: `\`${a.id}\``, inline: true },
      { name: 'Status', value: phaseOf(a, now), inline: true },
      { name: 'Type', value: a.type, inline: true },
      { name: 'Platforms', value: joinPlatforms(a.platforms), inline: true },
      { name: 'Versions', value: versions, inline: true },
      { name: 'Dismissible', value: a.isDismissible ? 'yes' : 'no', inline: true },
      { name: 'Window (WIB)', value: `${toWibInput(a.startAt)} → ${toWibInput(a.endAt)}` },
      { name: 'Link', value: a.link ?? NONE },
    ],
  };
}

export function previewView(a: Announcement, now: number, content?: string): View {
  return { content, embeds: [previewEmbed(a, now)], components: buttonsFor(a) };
}

export function withdrawConfirmView(a: Announcement, now: number): View {
  const row: APIActionRowComponent<APIButtonComponent> = {
    type: ComponentType.ActionRow,
    components: [
      button('Yes, withdraw', ButtonStyle.Danger, ButtonAction.WITHDRAW_CONFIRM, a.id),
      button('Cancel', ButtonStyle.Secondary, ButtonAction.SHOW, a.id),
    ],
  };
  const content =
    'Withdraw this announcement? Clients drop it at their next feed refresh. ' +
    'A push notification that already went out cannot be recalled.';
  return { content, embeds: [previewEmbed(a, now)], components: [row] };
}

export function listView(items: readonly Announcement[], now: number): View {
  if (items.length === 0) return { content: 'No drafts, scheduled or live announcements.' };
  const lines = items.map(
    (a) =>
      `\`${a.id}\` ${TYPE_EMOJI[a.type]} **${phaseOf(a, now)}** ${a.title} ` +
      `(${toWibInput(a.startAt)} → ${toWibInput(a.endAt)})`,
  );
  return { content: `${lines.join('\n')}\n\nOpen one with \`/announce show id:<id>\`.` };
}

function textField(
  id: string,
  label: string,
  style: TextInputStyle,
  opts: {
    value?: string;
    maxLength: number;
    isRequired: boolean;
    placeholder?: string;
  },
) {
  return {
    type: ComponentType.Label,
    label,
    component: {
      type: ComponentType.TextInput,
      custom_id: id,
      style,
      max_length: opts.maxLength,
      required: opts.isRequired,
      ...(opts.value ? { value: opts.value } : {}),
      ...(opts.placeholder ? { placeholder: opts.placeholder } : {}),
    },
  } as const;
}

/** The text form (5 fields, Discord's maximum); `current` prefills it for an edit. */
export function announcementModal(
  customId: string,
  title: string,
  current: Announcement | null,
): APIModalInteractionResponseCallbackData {
  const time = (value: number | undefined) => ({
    value: value === undefined ? undefined : toWibInput(value),
    maxLength: TIME_INPUT_LENGTH,
    isRequired: true,
    placeholder: TIME_PLACEHOLDER,
  });
  return {
    custom_id: customId,
    title,
    components: [
      textField(FieldId.TITLE, 'Title', TextInputStyle.Short, {
        value: current?.title,
        maxLength: TITLE_MAX_LENGTH,
        isRequired: true,
      }),
      textField(FieldId.MESSAGE, 'Message', TextInputStyle.Paragraph, {
        value: current?.message,
        maxLength: MESSAGE_MAX_LENGTH,
        isRequired: true,
      }),
      textField(FieldId.START, 'Start (WIB)', TextInputStyle.Short, time(current?.startAt)),
      textField(FieldId.END, 'End (WIB)', TextInputStyle.Short, time(current?.endAt)),
      textField(FieldId.LINK, 'Link (optional, official domains only)', TextInputStyle.Short, {
        value: current?.link ?? undefined,
        maxLength: LINK_MAX_LENGTH,
        isRequired: false,
      }),
    ],
  };
}
