import type { Logger } from 'pino';
import { WHATSAPP_TEMPLATE_LANGUAGE } from '../domain/notifications';
import { whatsAppSender } from '../integrations/whatsapp';
import type { AuthSmsHookInput } from '../schemas/auth.schema';
import { env } from '../utils/env';
import { forbidden, phoneTaken, whatsappNotAvailable } from '../utils/errors';
import { supabaseAdmin } from '../utils/supabase';

/**
 * Meta's authentication template for a phone code (P15 part 07): the code in its body and on its copy-code button.
 * Created and approved in the platform's business account under this name (docs/DEPLOYMENT.md "WhatsApp").
 */
export const PHONE_CODE_TEMPLATE = 'phone_code';

/**
 * Supabase Auth's Send SMS hook (POST /api/webhooks/auth-sms, signature already checked): delivers its 6-digit code on
 * WhatsApp from the platform's number to `sms.phone`, the number being proved (a phone change's new number, or the
 * account's own for a sign-in by phone). Refused, so Supabase Auth reports a failure and nothing is sent: an admin
 * (never verifies a phone, docs/PERMISSIONS.md), an account that is gone, and a number another customer has proved
 * (one person, one phone). The code and the number are never logged.
 */
export async function deliverPhoneCode({ user, sms }: AuthSmsHookInput, log: Logger) {
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('role, deleted_at')
    .eq('id', user.id)
    .maybeSingle()
    .throwOnError();
  if (!profile || profile.deleted_at) throw forbidden('No such account.');
  if (profile.role === 'ADMIN') throw forbidden('An admin does not verify a phone.');

  const { data: holders } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('phone', `+${sms.phone}`)
    .neq('id', user.id)
    .neq('role', 'ADMIN')
    .not('phone_verified_at', 'is', null)
    .limit(1)
    .throwOnError();
  if (holders.length > 0) throw phoneTaken();

  const sender = whatsAppSender();
  const from = env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID;
  if (!sender || !from) throw whatsappNotAvailable();
  await sender.sendTemplate(from, sms.phone, {
    name: PHONE_CODE_TEMPLATE,
    language: WHATSAPP_TEMPLATE_LANGUAGE,
    bodyParams: [sms.otp],
    urlButtonSuffix: sms.otp,
  });
  log.info({ userId: user.id }, 'Phone code sent');
}
