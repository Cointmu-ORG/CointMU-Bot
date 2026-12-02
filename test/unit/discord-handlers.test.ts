import type { APIModalInteractionResponseCallbackData } from 'discord.js';
import { describe, expect, it } from 'vitest';
import { buttonId, parseCustomId, saveModalId } from '../../src/discord-bot/custom-id.js';
import {
  AnnouncementInteractions,
  type CommandInput,
  type InteractionPort,
} from '../../src/discord-bot/handlers.js';
import { FieldId, type View } from '../../src/discord-bot/views.js';
import { ADMIN_ID, AnnouncementFixture } from '../support/announcements.js';

class FakePort implements InteractionPort {
  readonly userId = ADMIN_ID;
  readonly replies: View[] = [];
  readonly updates: View[] = [];
  readonly modals: APIModalInteractionResponseCallbackData[] = [];

  reply(view: View): Promise<void> {
    this.replies.push(view);
    return Promise.resolve();
  }

  update(view: View): Promise<void> {
    this.updates.push(view);
    return Promise.resolve();
  }

  showModal(modal: APIModalInteractionResponseCallbackData): Promise<void> {
    this.modals.push(modal);
    return Promise.resolve();
  }
}

const FORM = {
  [FieldId.TITLE]: 'Wallet update 1.3.0',
  [FieldId.MESSAGE]: 'Please update.',
  [FieldId.START]: '2026-12-02 12:00',
  [FieldId.END]: '2026-12-03 12:00',
  [FieldId.LINK]: '',
};
const readForm =
  (form: Record<string, string> = FORM) =>
  (id: string) =>
    form[id] ?? '';

const newCommand = (overrides: Partial<CommandInput> = {}): CommandInput => ({
  subcommand: 'new',
  type: 'update',
  platforms: 'desktop+mobile',
  isDismissible: null,
  minVersion: '1.0.0',
  maxVersion: null,
  id: null,
  ...overrides,
});

function setup() {
  const f = new AnnouncementFixture();
  return { f, handlers: new AnnouncementInteractions(f.service, () => f.clock) };
}

/** Runs /announce new and submits the form; returns the new draft's id. */
async function createDraft(handlers: AnnouncementInteractions, port: FakePort): Promise<string> {
  await handlers.onCommand(port, newCommand());
  const modal = port.modals.at(-1);
  if (!modal) throw new Error('no form shown');
  await handlers.onModal(port, modal.custom_id, readForm());
  const id = port.replies.at(-1)?.embeds?.[0]?.fields?.[0]?.value.replaceAll('`', '');
  if (!id) throw new Error('no preview');
  return id;
}

describe('AnnouncementInteractions', () => {
  it('new → form → draft preview with Publish/Edit/Discard', async () => {
    const { f, handlers } = setup();
    const port = new FakePort();

    const id = await createDraft(handlers, port);

    expect(port.modals[0]?.components).toHaveLength(5);
    const draft = f.service.get(id);
    expect(draft).toMatchObject({
      status: 'draft',
      type: 'update',
      platforms: ['desktop', 'mobile'],
      minVersion: '1.0.0',
      isDismissible: true,
      createdBy: ADMIN_ID,
    });
    const labels = port.replies
      .at(-1)
      ?.components?.[0]?.components.map((b) => ('label' in b ? b.label : ''));
    expect(labels).toEqual(['Publish', 'Edit', 'Discard']);
  });

  it('publish button publishes and swaps to Edit/Withdraw', async () => {
    const { f, handlers } = setup();
    const port = new FakePort();
    const id = await createDraft(handlers, port);

    await handlers.onButton(port, buttonId('publish', id));

    expect(f.service.get(id)?.status).toBe('published');
    expect(port.updates.at(-1)?.content).toBe('🚀 Published.');
    expect(f.feedIds()).toEqual([id]);
  });

  it('withdraw asks first, then withdraws on confirm', async () => {
    const { f, handlers } = setup();
    const port = new FakePort();
    const id = await f.published();

    await handlers.onButton(port, buttonId('withdraw', id));
    expect(f.service.get(id)?.status).toBe('published');
    expect(port.updates.at(-1)?.content).toContain('Withdraw this announcement?');

    await handlers.onButton(port, buttonId('withdraw-yes', id));
    expect(f.service.get(id)?.status).toBe('withdrawn');
  });

  it('edit opens a prefilled form and saves into the same announcement', async () => {
    const { f, handlers } = setup();
    const port = new FakePort();
    const id = await createDraft(handlers, port);

    await handlers.onButton(port, buttonId('edit', id));
    expect(port.modals.at(-1)?.custom_id).toBe(saveModalId(id));
    await handlers.onModal(port, saveModalId(id), readForm({ ...FORM, title: 'Renamed' }));

    expect(f.service.get(id)).toMatchObject({ title: 'Renamed', minVersion: '1.0.0' });
  });

  it('shows validation errors instead of saving', async () => {
    const { f, handlers } = setup();
    const port = new FakePort();
    await handlers.onCommand(port, newCommand());

    const form = { ...FORM, link: 'https://evil.example/', start: 'tomorrow' };
    await handlers.onModal(port, port.modals[0]?.custom_id ?? '', readForm(form));

    expect(port.replies.at(-1)?.content).toContain('❌ Not saved');
    expect(port.replies.at(-1)?.content).toContain('link:');
    expect(port.replies.at(-1)?.content).toContain('startAt:');
    expect(f.service.listOpen()).toEqual([]);
  });

  it('rejects malformed versions before showing the form', async () => {
    const { handlers } = setup();
    const port = new FakePort();

    await handlers.onCommand(port, newCommand({ minVersion: '1:2' }));

    expect(port.modals).toEqual([]);
    expect(port.replies[0]?.content).toContain('versions: must look like 1.2.3');
  });

  it.each(['ann:publish:0000000000', 'ann:publish:../x', 'other:thing', 'ann:create:x'])(
    'answers stale or forged custom id %s as expired',
    async (customId) => {
      const { handlers } = setup();
      const port = new FakePort();

      await handlers.onButton(port, customId);

      expect(port.updates[0]?.content).toContain('no longer valid');
    },
  );

  it('lists open announcements', async () => {
    const { f, handlers } = setup();
    const port = new FakePort();
    const id = await f.published();

    await handlers.onCommand(port, newCommand({ subcommand: 'list' }));

    expect(port.replies[0]?.content).toContain(`\`${id}\``);
    expect(port.replies[0]?.content).toContain('live');
  });
});

describe('parseCustomId', () => {
  it('round-trips the create form options', () => {
    const parsed = parseCustomId('ann:create:warning:mobile+cli:0:1.2.0:');

    expect(parsed).toEqual({
      kind: 'create',
      options: {
        type: 'warning',
        platforms: ['mobile', 'cli'],
        isDismissible: false,
        minVersion: '1.2.0',
        maxVersion: null,
      },
    });
  });
});
