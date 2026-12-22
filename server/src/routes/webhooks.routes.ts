import express, { Router } from 'express';
import { receiveWebhook, verifyWebhook } from '../controllers/whatsapp.controller';
import { env } from '../utils/env';
import { unauthorized } from '../utils/errors';

/** Largest webhook body accepted: Meta's payloads may be up to 3 MB (a batch); nginx allows the same for this path. */
export const WHATSAPP_WEBHOOK_BODY_LIMIT_BYTES = 3 * 1024 * 1024;

/**
 * Providers' webhooks (app.ts mounts this ahead of express.json() and the client-version gate): the raw bytes, which
 * the signature is computed over. WhatsApp's exists only while a provider is configured; with `none` it is 404.
 */
export const webhooksRouter = Router();

const whatsappOn: express.RequestHandler = (_req, _res, next) =>
  next(env.WHATSAPP_PROVIDER === 'none' ? 'router' : undefined);

webhooksRouter.get('/whatsapp', whatsappOn, verifyWebhook);
/**
 * Meta signs every delivery: a POST without the header is refused before its body is read (up to 3 MB otherwise), and
 * the connection closed so the unread body goes with it.
 */
const signed: express.RequestHandler = (req, res, next) => {
  if (req.header('x-hub-signature-256')) return next();
  res.set('Connection', 'close');
  next(unauthorized('Missing signature.'));
};

webhooksRouter.post(
  '/whatsapp',
  whatsappOn,
  signed,
  express.raw({ type: () => true, limit: WHATSAPP_WEBHOOK_BODY_LIMIT_BYTES }),
  receiveWebhook,
);
