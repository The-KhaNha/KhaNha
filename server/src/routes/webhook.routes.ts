import express, { Router } from 'express';
import { receiveWebhook } from '../controllers/webhook.controller';
import { webhookLimiter } from '../middleware/rateLimit';

/** The largest webhook body kept: far above any provider's event, far below anything that costs to read. */
const WEBHOOK_BODY_LIMIT = '256kb';

/**
 * Payment providers' webhooks (P5.4). Mounted in app.ts ahead of the flood limiter, the body-size pre-check,
 * express.json() and the client-version gate: the signature is computed over the raw bytes, and a provider sends no
 * client version. The limiter comes first, so a flood is refused before its body is read.
 */
export const webhookRouter = Router();

// Meta's WhatsApp webhook and Supabase Auth's Send SMS hook are not payment providers: each has its own raw-body route
// (webhooks.routes.ts), mounted later in app.ts, so this router steps aside for them.
webhookRouter.all(['/whatsapp', '/auth-sms'], (_req, _res, next) => next('router'));

webhookRouter.post(
  '/:provider',
  webhookLimiter,
  express.raw({ type: 'application/json', limit: WEBHOOK_BODY_LIMIT }),
  receiveWebhook,
);
