import type { Logger } from 'pino';
import { WHATSAPP_TEMPLATE_LANGUAGE } from '../domain/notifications';
import { whatsAppSender } from '../integrations/whatsapp';
import type { AuthSmsHookInput } from '../schemas/auth.schema';
import { env } from '../utils/env';
import {
  forbidden,
  IntegrationError,
  phoneCodeLimit,
  phoneTaken,
  whatsappNotAvailable,
} from '../utils/errors';
import { supabaseAdmin } from '../utils/supabase';

/**
 * Meta's authentication template for a phone code (P15 part 07): the code in its body and on its copy-code button.
 * Created and approved in the platform's business account under this name (docs/DEPLOYMENT.md "WhatsApp").
 */
export const PHONE_CODE_TEMPLATE = 'phone_code';

/** The wait a refused phone code asks for: its bounds count the last day (claim_phone_code). */
const PHONE_CODE_RETRY_SECONDS = 24 * 60 * 60;

/**
 * Supabase Auth's Send SMS hook (POST /api/webhooks/auth-sms, signature already checked): delivers its 6-digit code on
 * WhatsApp from the platform's number to `sms.phone`, the number being proved (a phone change's new number, or the
 * account's own for a sign-in by phone). Refused, so Supabase Auth reports a failure and nothing is sent: an admin
 * (never verifies a phone, docs/PERMISSIONS.md), an account that is gone, a number another customer has proved (one
 * person, one phone), a number outside PHONE_CODE_COUNTRY_CODES, and a send past the day's bounds per account, per
 * number and in all (RATE_LIMIT_PHONE_CODE_*, security scan F3 and F8). A call delivered again under the same
 * `webhookId` (its `webhook-id`) after a send that went out, or whose answer never came, sends and counts nothing; after
 * one Meta refused, it tries again. The code and the number are never logged.
 */
export async function deliverPhoneCode(
  { user, sms }: AuthSmsHookInput,
  webhookId: string,
  log: Logger,
) {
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
  if (!env.PHONE_CODE_COUNTRY_CODES.some((code) => sms.phone.startsWith(code)))
    throw forbidden('Codes are not sent to numbers in that country.');

  const sender = whatsAppSender();
  const from = env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID;
  if (!sender || !from) throw whatsappNotAvailable();
  // Counted before the send: a send that then fails still counted, so a failing number cannot be retried without end.
  const { data: claim } = await supabaseAdmin
    .rpc('claim_phone_code', {
      p_user_id: user.id,
      p_phone: sms.phone,
      p_user_max: env.RATE_LIMIT_PHONE_CODE_USER_MAX,
      p_phone_max: env.RATE_LIMIT_PHONE_CODE_NUMBER_MAX,
      p_daily_max: env.RATE_LIMIT_PHONE_CODE_DAILY_MAX,
      p_webhook_id: webhookId,
    })
    .throwOnError();
  if (claim === 'REPEAT') return;
  if (claim !== 'OK') throw phoneCodeLimit(PHONE_CODE_RETRY_SECONDS);
  try {
    await sender.sendTemplate(from, sms.phone, {
      name: PHONE_CODE_TEMPLATE,
      language: WHATSAPP_TEMPLATE_LANGUAGE,
      bodyParams: [sms.otp],
      urlButtonSuffix: sms.otp,
    });
  } catch (err) {
    // A send Meta refused is no send: its id is let go, so the same call delivered again tries once more. The attempt
    // still counts, so a failing number is not retried without end. One whose answer never came may have reached them,
    // so it keeps the id: a second code never goes out for one call.
    if (err instanceof IntegrationError && err.unknownOutcome) throw err;
    await supabaseAdmin
      .from('phone_code_sends')
      .update({ webhook_id: null })
      .eq('webhook_id', webhookId)
      .throwOnError();
    throw err;
  }
  log.info({ userId: user.id }, 'Phone code sent');
}
