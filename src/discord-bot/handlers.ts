import type { APIModalInteractionResponseCallbackData } from 'discord.js';
import { ANNOUNCEMENT_TYPES, type Announcement } from '../announcements/model.js';
import type { AnnouncementService, ServiceResult } from '../announcements/service.js';
import { parseWibInput } from '../announcements/time.js';
import type { DraftInput } from '../announcements/validate.js';
import { Subcommand } from './commands.js';
import {
  ButtonAction,
  createModalId,
  parseCustomId,
  parsePlatforms,
  saveModalId,
  type NewOptions,
} from './custom-id.js';
import {
  announcementModal,
  FieldId,
  listView,
  previewView,
  withdrawConfirmView,
  type View,
} from './views.js';

const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;
const EXPIRED = 'This form or button is no longer valid. Run `/announce list` again.';

/** What a handler can do with the interaction it got; implemented over discord.js. */
export interface InteractionPort {
  readonly userId: string;
  /** New ephemeral message. */
  reply(view: View): Promise<void>;
  /** Replaces the ephemeral message the pressed button belongs to. */
  update(view: View): Promise<void>;
  showModal(modal: APIModalInteractionResponseCallbackData): Promise<void>;
}

/** Slash command options, already read from the interaction (absent ones are null). */
export interface CommandInput {
  readonly subcommand: string;
  readonly type: string | null;
  readonly platforms: string | null;
  readonly isDismissible: boolean | null;
  readonly minVersion: string | null;
  readonly maxVersion: string | null;
  readonly id: string | null;
}

export type ReadField = (fieldId: string) => string;

const errorView = (errors: readonly string[]): View => ({
  content: `❌ Not saved:\n${errors.map((e) => `• ${e}`).join('\n')}`,
});

function readDraft(base: NewOptions, readField: ReadField): DraftInput {
  return {
    ...base,
    title: readField(FieldId.TITLE),
    message: readField(FieldId.MESSAGE),
    startAt: parseWibInput(readField(FieldId.START)),
    endAt: parseWibInput(readField(FieldId.END)),
    link: readField(FieldId.LINK) || null,
  };
}

/** The /announce flow: new → form → preview → publish, plus list, show, edit and withdraw. */
export class AnnouncementInteractions {
  constructor(
    private readonly service: AnnouncementService,
    private readonly now: () => number,
  ) {}

  async onCommand(port: InteractionPort, input: CommandInput): Promise<void> {
    if (input.subcommand === Subcommand.LIST) {
      await port.reply(listView(this.service.listOpen(), this.now()));
      return;
    }
    if (input.subcommand === Subcommand.SHOW) {
      const found = input.id ? this.service.get(input.id) : null;
      await port.reply(found ? previewView(found, this.now()) : { content: EXPIRED });
      return;
    }
    await this.startNew(port, input);
  }

  async onModal(port: InteractionPort, customId: string, readField: ReadField): Promise<void> {
    const parsed = parseCustomId(customId);
    let result: ServiceResult<Announcement>;
    if (parsed?.kind === 'create') {
      result = await this.service.createDraft(readDraft(parsed.options, readField), port.userId);
    } else if (parsed?.kind === 'save') {
      const current = this.service.get(parsed.id);
      if (!current) return port.reply({ content: EXPIRED });
      result = await this.service.update(parsed.id, readDraft(current, readField), port.userId);
    } else {
      return port.reply({ content: EXPIRED });
    }
    await port.reply(
      result.ok ? previewView(result.value, this.now(), '✅ Saved.') : errorView(result.errors),
    );
  }

  async onButton(port: InteractionPort, customId: string): Promise<void> {
    const parsed = parseCustomId(customId);
    const current = parsed?.kind === 'button' ? this.service.get(parsed.id) : null;
    if (parsed?.kind !== 'button' || !current) return port.update({ content: EXPIRED });
    const { action, id } = parsed;
    const now = this.now();
    const actions: Record<ButtonAction, () => Promise<void>> = {
      [ButtonAction.SHOW]: () => port.update(previewView(current, now)),
      [ButtonAction.EDIT]: () =>
        port.showModal(announcementModal(saveModalId(id), 'Edit announcement', current)),
      [ButtonAction.WITHDRAW]: () => port.update(withdrawConfirmView(current, now)),
      [ButtonAction.PUBLISH]: () =>
        this.showResult(port, this.service.publish(id, port.userId), '🚀 Published.'),
      [ButtonAction.WITHDRAW_CONFIRM]: () =>
        this.showResult(port, this.service.withdraw(id, port.userId), '↩️ Withdrawn.'),
      [ButtonAction.DISCARD]: async () => {
        const result = await this.service.discard(id, port.userId);
        await port.update(
          result.ok ? { content: '🗑️ Draft discarded.' } : errorView(result.errors),
        );
      },
    };
    await actions[action]();
  }

  private async startNew(port: InteractionPort, input: CommandInput): Promise<void> {
    const platforms = parsePlatforms(input.platforms ?? '');
    const type = ANNOUNCEMENT_TYPES.find((t) => t === input.type);
    const versions = [input.minVersion, input.maxVersion].filter((v) => v !== null);
    if (!platforms || !type) {
      await port.reply({ content: EXPIRED });
      return;
    }
    if (versions.some((v) => !SEMVER_PATTERN.test(v))) {
      await port.reply(errorView(['versions: must look like 1.2.3']));
      return;
    }
    const options: NewOptions = {
      type,
      platforms,
      isDismissible: input.isDismissible ?? true,
      minVersion: input.minVersion,
      maxVersion: input.maxVersion,
    };
    await port.showModal(announcementModal(createModalId(options), `New ${options.type}`, null));
  }

  private async showResult(
    port: InteractionPort,
    pending: Promise<ServiceResult<Announcement>>,
    message: string,
  ): Promise<void> {
    const result = await pending;
    await port.update(
      result.ok ? previewView(result.value, this.now(), message) : errorView(result.errors),
    );
  }
}
