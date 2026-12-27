import type { Request, Response } from 'express';
import { gatewayFor } from '../integrations/payments';
import { isPaymentProvider } from '../integrations/payments/port';
import { badRequest, IntegrationError, notFound } from '../utils/errors';
import { env } from '../utils/env';
import { recordPaymentEvent } from '../services/payment.service';

/**
 * POST /api/webhooks/:provider (P5.4; docs/PAYMENTS.md "Webhooks"). The provider's adapter checks the signature on the
 * raw body; a bad one is 400 with a warn line and nothing kept. A good one goes into the inbox (once: a retried
 * delivery is ignored) with its payment.webhook_received event, and is answered 200 at once: the worker acts on it.
 * No token and no client version: a provider calls this, not the app.
 */
export async function receiveWebhook(req: Request, res: Response): Promise<void> {
  const provider = req.params.provider as string;
  // The fake exists only where it is the configured provider (never in production), like its payment page.
  if (!isPaymentProvider(provider) || (provider === 'fake' && env.PAYMENT_PROVIDER !== 'fake'))
    throw notFound();
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const event = gatewayOrNotFound(provider).verifyWebhook(raw, req.headers);
  if (!event) {
    req.log.warn({ provider }, 'Webhook signature refused');
    throw badRequest('The webhook could not be verified.');
  }
  const kept = await recordPaymentEvent(provider, event);
  req.log.info(
    { provider, kind: event.kind, status: event.status, duplicate: !kept },
    'Webhook received',
  );
  res.json({ received: true });
}

/**
 * A provider with no keys here sends nothing here: its webhook is a 404 like an unknown one. Left as gatewayFor's 503,
 * any anonymous POST would log at error and count toward the 5xx alarms (security scan 27 December 2026, F11).
 */
function gatewayOrNotFound(provider: Parameters<typeof gatewayFor>[0]) {
  try {
    return gatewayFor(provider);
  } catch (err) {
    if (err instanceof IntegrationError && err.operation === 'configure') throw notFound();
    throw err;
  }
}
