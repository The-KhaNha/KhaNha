import { Router } from 'express';
import { fakeInbound } from '../controllers/whatsapp.controller';
import { validate } from '../middleware/validate';
import { fakeWhatsAppInboundSchema } from '../schemas/whatsapp.schema';
import { env } from '../utils/env';

/**
 * The fake WhatsApp's inbound door (P7-B.3a), beside the fake gateway's: a local run and the suite deliver a signed
 * message with no Meta account. It exists only while WHATSAPP_PROVIDER is `fake`, which production refuses, read on
 * every request; otherwise the path falls through to the 404.
 */
export const fakeWhatsAppRouter = Router();

fakeWhatsAppRouter.use((_req, _res, next) =>
  next(env.WHATSAPP_PROVIDER === 'fake' ? undefined : 'router'),
);
fakeWhatsAppRouter.post('/inbound', validate(fakeWhatsAppInboundSchema), fakeInbound);
