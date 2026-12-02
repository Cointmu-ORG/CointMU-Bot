import { once } from 'node:events';
import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Interaction,
  type ModalSubmitInteraction,
} from 'discord.js';
import type { AuditSink } from '../announcements/audit.js';
import type { Logger } from '../logger.js';
import { ANNOUNCE_COMMAND, COMMAND_DEFINITIONS, OptionName } from './commands.js';
import type { AnnouncementInteractions, InteractionPort } from './handlers.js';
import type { View } from './views.js';

const NO_MENTIONS = { parse: [] };
const WRONG_SERVER = 'This bot only manages announcements in the CointMU server.';
const FAILED = '⚠️ Something went wrong. The error was logged; try again.';

export interface DiscordAdminConfig {
  readonly token: string;
  /** Commands are registered and answered in this server only. */
  readonly guildId: string;
  readonly auditChannelId: string;
}

type Handled = ChatInputCommandInteraction | ButtonInteraction | ModalSubmitInteraction;

function portFor(interaction: Handled): InteractionPort {
  const ephemeral = (view: View) => ({
    content: view.content,
    embeds: view.embeds ?? [],
    components: view.components ?? [],
    allowedMentions: NO_MENTIONS,
  });
  return {
    userId: interaction.user.id,
    reply: async (view) => {
      await interaction.reply({ ...ephemeral(view), flags: MessageFlags.Ephemeral });
    },
    update: async (view) => {
      if (!interaction.isButton()) throw new Error('update needs a button interaction');
      await interaction.update({ ...ephemeral(view), content: view.content ?? '' });
    },
    showModal: async (modal) => {
      if (interaction.isModalSubmit()) throw new Error('a form cannot open another form');
      await interaction.showModal(modal);
    },
  };
}

/**
 * The Discord side of announcements, over the gateway (outbound websocket only, Guilds intent).
 * Also the audit sink: it posts each action to the audit channel without pinging anyone.
 */
export class DiscordAdminBot implements AuditSink {
  private readonly client = new Client({ intents: [GatewayIntentBits.Guilds] });

  constructor(
    private readonly config: DiscordAdminConfig,
    private readonly log: Logger,
  ) {}

  /** Logs in, waits for the gateway, then (re)registers /announce in the configured server. */
  async start(interactions: AnnouncementInteractions): Promise<void> {
    this.client.on(Events.InteractionCreate, (interaction) => {
      void this.dispatch(interactions, interaction);
    });
    const ready = once(this.client, Events.ClientReady);
    await this.client.login(this.config.token);
    await ready;
    const guild = await this.client.guilds.fetch(this.config.guildId);
    await guild.commands.set(COMMAND_DEFINITIONS);
    this.log.info('discord admin bot ready', { user: this.client.user?.tag, guild: guild.name });
  }

  async post(text: string): Promise<void> {
    const channel = await this.client.channels.fetch(this.config.auditChannelId);
    if (!channel?.isSendable()) throw new Error('audit channel is not a sendable text channel');
    await channel.send({ content: text, allowedMentions: NO_MENTIONS });
  }

  async stop(): Promise<void> {
    await this.client.destroy();
  }

  private async dispatch(handlers: AnnouncementInteractions, interaction: Interaction) {
    if (
      !interaction.isChatInputCommand() &&
      !interaction.isButton() &&
      !interaction.isModalSubmit()
    ) {
      return;
    }
    const port = portFor(interaction);
    try {
      if (interaction.guildId !== this.config.guildId) {
        await port.reply({ content: WRONG_SERVER });
      } else if (interaction.isChatInputCommand()) {
        await this.onCommand(handlers, interaction, port);
      } else if (interaction.isButton()) {
        await handlers.onButton(port, interaction.customId);
      } else {
        const read = (id: string) => interaction.fields.getTextInputValue(id);
        await handlers.onModal(port, interaction.customId, read);
      }
    } catch (error) {
      this.log.error('discord interaction failed', { user: interaction.user.id, error });
      if (!interaction.replied && !interaction.deferred) {
        await port.reply({ content: FAILED }).catch((replyError: unknown) => {
          this.log.warn('discord error reply failed', { error: replyError });
        });
      }
    }
  }

  private async onCommand(
    handlers: AnnouncementInteractions,
    interaction: ChatInputCommandInteraction,
    port: InteractionPort,
  ): Promise<void> {
    if (interaction.commandName !== ANNOUNCE_COMMAND) return;
    const { options } = interaction;
    await handlers.onCommand(port, {
      subcommand: options.getSubcommand(),
      type: options.getString(OptionName.TYPE),
      platforms: options.getString(OptionName.PLATFORMS),
      isDismissible: options.getBoolean(OptionName.DISMISSIBLE),
      minVersion: options.getString(OptionName.MIN_VERSION),
      maxVersion: options.getString(OptionName.MAX_VERSION),
      id: options.getString(OptionName.ID),
    });
  }
}
