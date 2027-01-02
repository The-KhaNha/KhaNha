import { z } from 'zod';
import { INBOUND_TEXT_MAX } from '../integrations/whatsapp/port';
import { typedText, visibleLength } from './common';
import { LIMITS } from './limits';

/** How long a link code may be sent from WhatsApp (a platform constant: the plan's "Settings" list). */
export const WHATSAPP_LINK_CODE_MINUTES = 10;

export const WHATSAPP_STATUSES = ['OFF', 'PENDING', 'LIVE'] as const;
export type WhatsAppStatus = (typeof WHATSAPP_STATUSES)[number];

const phoneNumberId = z
  .string('Enter the phone number id Meta shows.')
  .regex(/^\d{1,32}$/, 'The phone number id is the digits Meta shows for the number.');
// Digits with the country code, as wa.me wants it; a leading + and spaces are dropped first.
export const waNumber = z
  .string('Enter the WhatsApp number.')
  .transform((value) => value.replace(/[\s()+-]/g, ''))
  .pipe(
    z
      .string()
      .regex(
        new RegExp(`^\\d{${LIMITS.phoneDigits.min},${LIMITS.phoneDigits.max}}$`),
        'Enter the number with its country code, digits only.',
      ),
  );

/** PATCH /api/admin/stores/:storeId/whatsapp: the number Meta approved for the store, and its state. */
export const storeWhatsAppSchema = z
  .object({
    phoneNumberId: phoneNumberId.nullable(),
    number: waNumber.nullable(),
    status: z.enum(WHATSAPP_STATUSES, 'Status must be OFF, PENDING or LIVE.'),
    /** On the platform's shared KhaNha number (P16, D2); left out, it stays as it is (an older admin client). */
    shared: z.boolean().optional(),
  })
  .strict()
  .refine((v) => v.status !== 'LIVE' || (v.phoneNumberId !== null && v.number !== null), {
    message: 'A live number needs its phone number id and its number.',
    path: ['status'],
  });
export type StoreWhatsAppInput = z.infer<typeof storeWhatsAppSchema>;

export const storeIdParamsSchema = z.object({ storeId: z.uuid('Store not found.') });

/** POST /api/me/whatsapp/link-code: the café whose number the customer will write to. */
export const whatsappLinkCodeSchema = z.object({ storeId: z.uuid('Store not found.') }).strict();
export type WhatsAppLinkCodeInput = z.infer<typeof whatsappLinkCodeSchema>;

/** PATCH /api/me/whatsapp: order updates on or off. */
export const whatsappUpdatesSchema = z.object({ updates: z.boolean() }).strict();
export type WhatsAppUpdatesInput = z.infer<typeof whatsappUpdatesSchema>;

/**
 * The handover the member is looking at (the chat's `handedOverAt`): a reply or hand-back meant for it is refused once
 * the customer has handed the chat over again. Optional: a client that does not send it acts on the chat as it is.
 */
const handedOverAt = z.iso
  .datetime({ offset: true, message: 'The handover time is not valid.' })
  .optional();

/** Meta's longest caption on a photo. */
export const PHOTO_CAPTION_MAX = 1024;

/**
 * POST /api/stores/:storeId/chats/:chatId/messages: a member's reply, sent as WhatsApp text (up to 4096), or a photo
 * they uploaded for the chat (`photoUploadId`, P16 PR 07) with `body` as its optional caption (up to 1024).
 */
export const chatReplySchema = z
  .object({
    body: typedText(INBOUND_TEXT_MAX, `Keep it under ${INBOUND_TEXT_MAX} characters.`).default(''),
    // One per draft, kept until it is sent: the same key again never sends the reply twice.
    clientKey: z.uuid('The reply key is not valid.').optional(),
    handedOverAt,
    photoUploadId: z.uuid('The photo is not valid.').optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.photoUploadId && visibleLength(value.body) === 0)
      ctx.addIssue({ code: 'custom', path: ['body'], message: 'Write a message first.' });
    if (value.photoUploadId && value.body.length > PHOTO_CAPTION_MAX)
      ctx.addIssue({
        code: 'custom',
        path: ['body'],
        message: `Keep a photo's caption under ${PHOTO_CAPTION_MAX} characters.`,
      });
  });
export type ChatReplyInput = z.infer<typeof chatReplySchema>;

/** A page of the chat list: the chat's customer time and id (`<ISO time>_<uuid>`), as the last page's nextCursor. */
const CHAT_CURSOR =
  /^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** GET /api/stores/:storeId/chats: the page after `before` (the previous page's nextCursor); none is the newest. */
export const chatListQuerySchema = z
  .object({
    before: z
      .string()
      .regex(CHAT_CURSOR, 'before is not a valid cursor.')
      // The shape alone lets "2027-99-99" through to the database, which refuses it with a 500.
      .refine(
        (cursor) =>
          z.iso.datetime({ offset: true }).safeParse(cursor.slice(0, cursor.lastIndexOf('_')))
            .success,
        'before is not a valid cursor.',
      )
      .optional(),
  })
  .strict();
export type ChatListQuery = z.infer<typeof chatListQuerySchema>;

/** GET /api/stores/:storeId/chats/:chatId/messages: the messages older than `before` (the oldest one shown). */
export const chatThreadQuerySchema = z
  .object({
    before: z.iso.datetime({ offset: true, message: 'before must be a time.' }).optional(),
  })
  .strict();
export type ChatThreadQuery = z.infer<typeof chatThreadQuerySchema>;

/** POST /api/stores/:storeId/chats/:chatId/release: "Hand back to the bot". No body is the chat as it is. */
export const chatReleaseSchema = z.object({ handedOverAt }).strict().default({});
export type ChatReleaseInput = z.infer<typeof chatReleaseSchema>;

/** Meta retries a webhook for up to 7 days; the fake goes no further back. */
const LATE_DELIVERY_MAX_SECONDS = 7 * 24 * 60 * 60;

/** POST /api/fake-whatsapp/inbound (not in production): a message as a customer would send it to a café's number. */
export const fakeWhatsAppInboundSchema = z
  .object({
    phoneNumberId,
    from: z.string().regex(/^\d{6,20}$/),
    fromUserId: z.string().min(1).max(160).optional(),
    text: z.string().min(1).max(INBOUND_TEXT_MAX).optional(),
    /** A tap on one of the bot's buttons or list rows, by its id, in place of a text. */
    replyId: z.string().min(1).max(256).optional(),
    /** A photo or sticker (P16 PR 06), `text` its caption; the fake provider serves its picture. */
    media: z.enum(['image', 'sticker']).optional(),
    name: z.string().min(1).max(100).optional(),
    messageId: z.string().min(1).max(256).optional(),
    /** How long ago the customer sent it (Meta's `timestamp`): a delivery Meta made late. Default: now. */
    sentSecondsAgo: z.number().int().min(0).max(LATE_DELIVERY_MAX_SECONDS).optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.media ? v.replyId === undefined : (v.text === undefined) !== (v.replyId === undefined),
    { message: 'Send a text, a replyId, or a media with an optional text.' },
  );
export type FakeWhatsAppInboundInput = z.infer<typeof fakeWhatsAppInboundSchema>;
