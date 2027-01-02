import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * WhatsApp on Meta's Cloud API (P7-B.3a, ADR-013). Every café's number sits in the platform's business account, so
 * one token sends from all of them: each send names the number it goes **from** (Meta's `phone_number_id`).
 * `to` is the chat's id as stored on the profile: a business-scoped user id (`IN.1234…`) or a WhatsApp number.
 */

/** A template's filled-in parts: the body's positional values and the "View order" URL button's suffix. */
export interface TemplateMessage {
  name: string;
  /** Meta's language code; English first (D13). */
  language: string;
  bodyParams: string[];
  /** Replaces `{{1}}` at the end of the template's first URL button. */
  urlButtonSuffix?: string;
}

/**
 * Sends one message and resolves Meta's message id. Throws an IntegrationError when it fails, retryable when a later
 * try may succeed (a timeout, a 429, a 5xx, Meta's own throttling codes).
 */
export interface WhatsAppSender {
  sendText(from: string, to: string, text: string): Promise<string>;
  /** `interactive` is Meta's object as is (reply buttons, a list, a URL button); the bot builds it (P7-B.3b). */
  sendInteractive(from: string, to: string, interactive: Record<string, unknown>): Promise<string>;
  sendTemplate(from: string, to: string, template: TemplateMessage): Promise<string>;
  /** A contact card: the bot's "Call" (P7-B.3b). `phone` as the café wrote it. */
  sendContact(from: string, to: string, contact: { name: string; phone: string }): Promise<string>;
  /**
   * A photo or sticker the customer sent (P16 PR 06): Meta's short-lived link for `mediaId`, then its bytes. Refuses
   * (not retryable) a file over `maxBytes`. Throws an IntegrationError like a send.
   */
  downloadMedia(mediaId: string, maxBytes: number): Promise<{ bytes: Buffer; mime: string }>;
  /** A staff photo for a chat (P16 PR 07): uploaded to Meta from the café's number, its media id back. JPEG or PNG. */
  uploadMedia(from: string, bytes: Buffer, mime: 'image/jpeg' | 'image/png'): Promise<string>;
  /** Sends an uploaded photo (`mediaId`) with an optional caption; resolves Meta's message id, as sendText does. */
  sendImage(from: string, to: string, mediaId: string, caption?: string): Promise<string>;
}

/**
 * One inbound message, as the webhook needs it. Text is kept only for `text` messages; for a tap on one of the bot's
 * buttons or list rows (`interactive`) it is the reply's id, which the customer's app could forge: the bot trusts none.
 */
export interface InboundMessage {
  messageId: string;
  /** The number it was sent to: which café. */
  phoneNumberId: string;
  /** Who sent it: the business-scoped user id, else the number. */
  waId: string;
  /** The sender's number, digits only, when Meta includes it (it may not for a user with a username). */
  senderPhone: string | null;
  type: string;
  text: string | null;
  /** The name WhatsApp shows for the sender (contacts[].profile.name), when Meta sent one. */
  senderName: string | null;
  /** When the customer sent it (Meta's `timestamp`, Unix seconds), ISO; null when absent or not a time. */
  sentAt: string | null;
  /** The label of the button or list row tapped (`interactive`), as the customer saw it; the chat history shows it. */
  title: string | null;
  /** A photo's or sticker's media id and type, to fetch from Meta (a photo's caption is `text`); null for the rest. */
  media: { id: string; mime: string } | null;
}

/** The kinds whose picture the chat shows (D11); any other kind is a labelled placeholder. */
export const SHOWN_MEDIA = new Set(['image', 'sticker']);

/** Longest text kept from one message (whatsapp_events.body); WhatsApp allows 4096. */
export const INBOUND_TEXT_MAX = 4096;
/** Longest sender name kept (whatsapp_events.sender_name). */
export const SENDER_NAME_MAX = 100;
/** Most characters of a tapped choice's label kept (Meta allows 20 for a button, 24 for a list row; the column 100). */
export const TAP_TITLE_MAX = 100;

/**
 * Checks `X-Hub-Signature-256` (`sha256=<hex HMAC-SHA256 of the raw body with the app secret>`), in constant time.
 * Any other shape, a missing header or a missing secret is false.
 */
export function verifySignature(
  rawBody: Buffer,
  header: string | undefined,
  appSecret: string | undefined,
): boolean {
  if (!appSecret || !header?.startsWith('sha256=')) return false;
  const expected = createHmac('sha256', appSecret).update(rawBody).digest();
  const given = Buffer.from(header.slice('sha256='.length), 'hex');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** What the fake and the tests send: the header Meta would. */
export function signPayload(rawBody: Buffer, appSecret: string): string {
  return `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
}

const str = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length > 0 && value.length <= max ? value : null;
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;

/** The first `max` code points (the database counts characters, and a cut must not split a surrogate pair). */
export const truncateCodePoints = (text: string, max: number) =>
  [...text.slice(0, max * 2)].slice(0, max).join('');

/**
 * The messages in a webhook body (`entry[].changes[].value.messages[]`, field `messages`). Status updates and
 * anything malformed are left out; a body that is not Meta's shape is no messages.
 */
export function parseInbound(body: unknown): InboundMessage[] {
  const messages: InboundMessage[] = [];
  for (const entry of asArray(field(body, 'entry'))) {
    for (const change of asArray(field(entry, 'changes'))) {
      if (field(change, 'field') !== 'messages') continue;
      const value = field(change, 'value');
      const phoneNumberId = str(field(field(value, 'metadata'), 'phone_number_id'), 32);
      if (!phoneNumberId || !/^\d+$/.test(phoneNumberId)) continue;
      const contacts = asArray(field(value, 'contacts'));
      for (const message of asArray(field(value, 'messages'))) {
        const messageId = str(field(message, 'id'), 256);
        const from = str(field(message, 'from'), 20);
        const senderPhone = from && /^\d{6,20}$/.test(from) ? from : null;
        const waId = str(field(message, 'from_user_id'), 160) ?? senderPhone;
        const type = str(field(message, 'type'), 40);
        if (!messageId || !waId || !type) continue;
        const interactive = field(message, 'interactive');
        const tapped = field(interactive, 'button_reply') ?? field(interactive, 'list_reply');
        const title = type === 'interactive' ? field(tapped, 'title') : null;
        const picture = SHOWN_MEDIA.has(type) ? field(message, type) : undefined;
        const mediaId = str(field(picture, 'id'), 256);
        const mime = str(field(picture, 'mime_type'), 100);
        const body =
          type === 'text'
            ? field(field(message, 'text'), 'body')
            : picture !== undefined
              ? field(picture, 'caption')
              : type === 'interactive'
                ? (field(field(interactive, 'button_reply'), 'id') ??
                  field(field(interactive, 'list_reply'), 'id'))
                : null;
        const contact = contacts.find(
          (c) => field(c, 'user_id') === waId || field(c, 'wa_id') === senderPhone,
        );
        const name = field(field(contact, 'profile'), 'name');
        const timestamp = str(field(message, 'timestamp'), 12);
        messages.push({
          messageId,
          phoneNumberId,
          waId,
          senderPhone,
          type,
          text: typeof body === 'string' ? truncateCodePoints(body, INBOUND_TEXT_MAX) : null,
          senderName:
            typeof name === 'string' && name.trim()
              ? truncateCodePoints(name.trim(), SENDER_NAME_MAX)
              : null,
          sentAt:
            timestamp && /^\d+$/.test(timestamp)
              ? new Date(Number(timestamp) * 1000).toISOString()
              : null,
          title:
            typeof title === 'string' && title.trim()
              ? truncateCodePoints(title.trim(), TAP_TITLE_MAX)
              : null,
          media: mediaId && mime && /^[\w.-]+$/.test(mediaId) ? { id: mediaId, mime } : null,
        });
      }
    }
  }
  return messages;
}
