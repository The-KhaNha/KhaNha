import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import { signPayload } from '../integrations/whatsapp/port';
import { currentUser, requestContext } from '../middleware/auth';
import { whatsappInboundAllowed } from '../middleware/rateLimit';
import type {
  FakeWhatsAppInboundInput,
  StoreWhatsAppInput,
  WhatsAppLinkCodeInput,
  WhatsAppUpdatesInput,
} from '../schemas/whatsapp.schema';
import * as whatsappService from '../services/whatsapp.service';
import type { BodyHandler } from '../types/http';
import { env } from '../utils/env';
import { unauthorized } from '../utils/errors';

/** GET /api/webhooks/whatsapp: Meta's verification challenge, echoed as plain text when the token matches. */
export const verifyWebhook: RequestHandler = (req, res) => {
  const challenge = whatsappService.verificationChallenge(req.query);
  if (challenge === null) {
    res.sendStatus(403);
    return;
  }
  res.type('text/plain').send(challenge);
};

/** Stores and queues a signed delivery; null when the signature failed. Shared by the webhook and the fake. */
function receive(req: Request, raw: Buffer, signature: string | undefined) {
  return whatsappService.receiveWebhook(raw, signature, String(req.id), whatsappInboundAllowed);
}

/**
 * POST /api/webhooks/whatsapp, with the raw body (routes/webhooks.routes.ts). A bad signature is 401 and stores
 * nothing; a good one is 200 once its messages are stored and queued, before any of them is handled. Counts only:
 * never a sender, a number or a text.
 */
export async function receiveWebhook(req: Request, res: Response): Promise<void> {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const counts = await receive(req, raw, req.get('x-hub-signature-256'));
  if (!counts) throw unauthorized('Signature does not match.');
  req.log.info(counts, 'WhatsApp webhook received');
  res.sendStatus(200);
}

/**
 * POST /api/fake-whatsapp/inbound (only while WHATSAPP_PROVIDER is `fake`, which production refuses): builds the body
 * Meta would send for one text message, one tap on a button or one photo or sticker, signs it with the app secret and delivers it the webhook's way.
 */
export const fakeInbound: BodyHandler<FakeWhatsAppInboundInput> = async (req, res) => {
  const { phoneNumberId, from, fromUserId, text, replyId, media, name, messageId, sentSecondsAgo } =
    req.body;
  const content = media
    ? {
        type: media,
        [media]: {
          id: String(Date.now()),
          mime_type: media === 'image' ? 'image/jpeg' : 'image/webp',
          ...(text && { caption: text }),
        },
      }
    : replyId === undefined
      ? { type: 'text', text: { body: text } }
      : {
          type: 'interactive',
          interactive: { type: 'button_reply', button_reply: { id: replyId, title: replyId } },
        };
  const raw = Buffer.from(
    JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: '0',
          changes: [
            {
              field: 'messages',
              value: {
                messaging_product: 'whatsapp',
                metadata: { display_phone_number: phoneNumberId, phone_number_id: phoneNumberId },
                ...(name && { contacts: [{ profile: { name }, wa_id: from }] }),
                messages: [
                  {
                    from,
                    ...(fromUserId && { from_user_id: fromUserId }),
                    id: messageId ?? `wamid.fake.${randomUUID()}`,
                    timestamp: String(Math.floor(Date.now() / 1000) - (sentSecondsAgo ?? 0)),
                    ...content,
                  },
                ],
              },
            },
          ],
        },
      ],
    }),
  );
  const secret = env.WHATSAPP_APP_SECRET;
  const counts = secret ? await receive(req, raw, signPayload(raw, secret)) : null;
  res.json({ delivered: counts !== null, ...counts });
};

export const listStoreWhatsApp: RequestHandler = async (_req, res) => {
  // The cafés' numbers are an admin's: kept out of the browser's cache, as the audit list is.
  res.set('Cache-Control', 'no-store').json({ stores: await whatsappService.listStoreWhatsApp() });
};

export const setStoreWhatsApp: BodyHandler<StoreWhatsAppInput, { storeId: string }> = async (
  req,
  res,
) => {
  const ctx = requestContext(req);
  const store = await whatsappService.setStoreWhatsApp(req.params.storeId, req.body, ctx);
  // The state only: the number and its id are in audit_log.
  req.log.info(
    { storeId: store.storeId, status: store.status, by: ctx.actor.id },
    'Store WhatsApp changed',
  );
  res.json({ store });
};

export const createLinkCode: BodyHandler<WhatsAppLinkCodeInput> = async (req, res) => {
  const link = await whatsappService.createLinkCode(currentUser(req).id, req.body.storeId);
  // Carries a live code: never kept by a browser or a proxy.
  res.set('Cache-Control', 'no-store').status(201).json({ link });
};

export const setUpdates: BodyHandler<WhatsAppUpdatesInput> = async (req, res) => {
  await whatsappService.setWhatsAppUpdates(
    currentUser(req).id,
    req.body.updates,
    requestContext(req),
  );
  res.sendStatus(204);
};

export const unlink: RequestHandler = async (req, res) => {
  await whatsappService.unlinkWhatsApp(currentUser(req).id, requestContext(req));
  res.sendStatus(204);
};
