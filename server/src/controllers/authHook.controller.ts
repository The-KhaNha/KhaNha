import type { Request, Response } from 'express';
import { authSmsHookSchema } from '../schemas/auth.schema';
import { deliverPhoneCode } from '../services/phoneCode.service';
import { env } from '../utils/env';
import { badRequest, unauthorized } from '../utils/errors';
import { verifyStandardWebhook } from '../utils/standardWebhook';

/**
 * POST /api/webhooks/auth-sms (routes/webhooks.routes.ts, raw body): Supabase Auth's Send SMS hook. A call not signed
 * with AUTH_SMS_HOOK_SECRET is 401 and sends nothing; a signed one is 200 `{}` once the code is on its way, or at once
 * for a `webhook-id` already sent (Supabase Auth retrying, or a replay). Supabase
 * Auth treats any other answer as a failure and tells the person the code could not be sent.
 */
export async function authSms(req: Request, res: Response): Promise<void> {
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  const id = req.get('webhook-id');
  const signed = verifyStandardWebhook(
    raw,
    {
      id,
      timestamp: req.get('webhook-timestamp'),
      signature: req.get('webhook-signature'),
    },
    env.AUTH_SMS_HOOK_SECRET,
  );
  if (!signed || !id) throw unauthorized('Signature does not match.');
  let body: unknown;
  try {
    body = JSON.parse(raw.toString('utf8'));
  } catch {
    throw badRequest('The body is not JSON.');
  }
  const parsed = authSmsHookSchema.safeParse(body);
  if (!parsed.success) throw badRequest('Not a Send SMS hook call.');
  await deliverPhoneCode(parsed.data, id, req.log);
  res.status(200).json({});
}
