import { z } from 'zod';
import { INBOUND_TEXT_MAX } from '../integrations/whatsapp/port';
import { LIMITS } from './limits';

/** How long a link code may be sent from WhatsApp (a platform constant: the plan's "Settings" list). */
export const WHATSAPP_LINK_CODE_MINUTES = 10;

export const WHATSAPP_STATUSES = ['OFF', 'PENDING', 'LIVE'] as const;
export type WhatsAppStatus = (typeof WHATSAPP_STATUSES)[number];

const phoneNumberId = z
  .string('Enter the phone number id Meta shows.')
  .regex(/^\d{1,32}$/, 'The phone number id is the digits Meta shows for the number.');
// Digits with the country code, as wa.me wants it; a leading + and spaces are dropped first.
const waNumber = z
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

/** POST /api/fake-whatsapp/inbound (not in production): a message as a customer would send it to a café's number. */
export const fakeWhatsAppInboundSchema = z
  .object({
    phoneNumberId,
    from: z.string().regex(/^\d{6,20}$/),
    fromUserId: z.string().min(1).max(160).optional(),
    text: z.string().min(1).max(INBOUND_TEXT_MAX),
    messageId: z.string().min(1).max(256).optional(),
  })
  .strict();
export type FakeWhatsAppInboundInput = z.infer<typeof fakeWhatsAppInboundSchema>;
