import { z } from 'zod';

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
/** Expo accepts at most 100 messages per request. */
export const EXPO_MAX_BATCH = 100;
const REQUEST_TIMEOUT_MS = 15_000;

/** Expo's ticket error for a token that will never work again: the token must be dropped. */
export const DEVICE_NOT_REGISTERED = 'DeviceNotRegistered';

export interface PushMessage {
  readonly to: string;
  readonly title: string;
  readonly body: string;
  readonly data: Readonly<Record<string, string>>;
}

/** One per message, in request order. */
export interface PushTicket {
  readonly isOk: boolean;
  /** Expo's `details.error` (e.g. DeviceNotRegistered), or its message; null when ok. */
  readonly error: string | null;
}

export interface PushSender {
  /** Sends up to EXPO_MAX_BATCH messages; throws when the whole request failed. */
  send(messages: readonly PushMessage[]): Promise<PushTicket[]>;
}

const ticketSchema = z.union([
  z.object({ status: z.literal('ok') }),
  z.object({
    status: z.literal('error'),
    message: z.string().optional(),
    details: z.object({ error: z.string().optional() }).optional(),
  }),
]);
const responseSchema = z.object({ data: z.array(ticketSchema) });

export class ExpoPushError extends Error {
  override name = 'ExpoPushError';
}

/** Expo Push API over Node's fetch. The access token is optional (Expo "enhanced security"). */
export class HttpExpoPush implements PushSender {
  constructor(
    private readonly accessToken: string | null,
    private readonly url: string = EXPO_PUSH_URL,
  ) {}

  async send(messages: readonly PushMessage[]): Promise<PushTicket[]> {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
      },
      body: JSON.stringify(messages.map((m) => ({ ...m, sound: 'default', priority: 'high' }))),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = responseSchema.safeParse(await response.json().catch(() => null));
    if (!response.ok || !body.success) {
      throw new ExpoPushError(`expo push failed (${response.status})`);
    }
    if (body.data.data.length !== messages.length) {
      throw new ExpoPushError(
        `expo returned ${body.data.data.length} tickets for ${messages.length}`,
      );
    }
    return body.data.data.map((ticket) =>
      ticket.status === 'ok'
        ? { isOk: true, error: null }
        : { isOk: false, error: ticket.details?.error ?? ticket.message ?? 'unknown error' },
    );
  }
}

/** DRY_RUN stand-in: prints what would be pushed. Never touches the network. */
export class DryRunExpoPush implements PushSender {
  constructor(private readonly print: (text: string) => void) {}

  send(messages: readonly PushMessage[]): Promise<PushTicket[]> {
    const first = messages[0];
    this.print(`[DRY-RUN] expo push x${messages.length}: ${first?.title ?? ''}\n`);
    return Promise.resolve(messages.map(() => ({ isOk: true, error: null })));
  }
}
