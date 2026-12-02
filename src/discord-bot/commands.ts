import {
  ApplicationCommandOptionType,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import { ANNOUNCEMENT_TYPES, Platform, PLATFORMS } from '../announcements/model.js';
import { joinPlatforms } from './custom-id.js';

export const ANNOUNCE_COMMAND = 'announce';

export const Subcommand = { NEW: 'new', LIST: 'list', SHOW: 'show' } as const;

export const OptionName = {
  TYPE: 'type',
  PLATFORMS: 'platforms',
  DISMISSIBLE: 'dismissible',
  MIN_VERSION: 'min_version',
  MAX_VERSION: 'max_version',
  ID: 'id',
} as const;

/** Keeps the create form's custom id under Discord's 100-char limit. */
export const VERSION_MAX_LENGTH = 20;
const ID_LENGTH = 10;

const { DESKTOP, MOBILE, CLI } = Platform;
const PLATFORM_CHOICES = [
  [DESKTOP, MOBILE, CLI],
  [MOBILE],
  [DESKTOP],
  [CLI],
  [DESKTOP, MOBILE],
  [DESKTOP, CLI],
  [MOBILE, CLI],
].map((platforms) => {
  const value = joinPlatforms(platforms);
  return { name: platforms.length === PLATFORMS.length ? `all (${value})` : value, value };
});

const versionOption = (name: string, description: string) => ({
  type: ApplicationCommandOptionType.String as const,
  name,
  description,
  max_length: VERSION_MAX_LENGTH,
});

/** Registered as guild commands on the configured server only. */
export const COMMAND_DEFINITIONS: RESTPostAPIChatInputApplicationCommandsJSONBody[] = [
  {
    name: ANNOUNCE_COMMAND,
    description: 'Manage announcements for the desktop, mobile and CLI apps',
    options: [
      {
        type: ApplicationCommandOptionType.Subcommand,
        name: Subcommand.NEW,
        description: 'Create a draft: pick the type and targets, then fill in the form',
        options: [
          {
            type: ApplicationCommandOptionType.String,
            name: OptionName.TYPE,
            description: 'info = blue, update = green, maintenance = orange, warning = red',
            required: true,
            choices: ANNOUNCEMENT_TYPES.map((type) => ({ name: type, value: type })),
          },
          {
            type: ApplicationCommandOptionType.String,
            name: OptionName.PLATFORMS,
            description: 'Which apps show it (only mobile gets a push notification)',
            required: true,
            choices: PLATFORM_CHOICES,
          },
          {
            type: ApplicationCommandOptionType.Boolean,
            name: OptionName.DISMISSIBLE,
            description: 'Users can close the banner (default yes; warnings never can)',
          },
          versionOption(OptionName.MIN_VERSION, 'Lowest app version that shows it, e.g. 1.2.0'),
          versionOption(OptionName.MAX_VERSION, 'Highest app version that shows it, e.g. 1.9.9'),
        ],
      },
      {
        type: ApplicationCommandOptionType.Subcommand,
        name: Subcommand.LIST,
        description: 'Drafts, scheduled and live announcements',
      },
      {
        type: ApplicationCommandOptionType.Subcommand,
        name: Subcommand.SHOW,
        description: 'Preview one announcement to publish, edit, discard or withdraw it',
        options: [
          {
            type: ApplicationCommandOptionType.String,
            name: OptionName.ID,
            description: 'The id from /announce list',
            required: true,
            min_length: ID_LENGTH,
            max_length: ID_LENGTH,
          },
        ],
      },
    ],
  },
];
