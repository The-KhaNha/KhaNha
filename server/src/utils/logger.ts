import pino from 'pino';
import { env } from './env';

/**
 * Paths blanked out of every log line. `*.x` matches one level down (e.g. `body.email`, `user.phone`).
 * pino-http logs request headers, so the auth header and cookies are listed explicitly.
 */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  'password',
  'token',
  'access_token',
  'refresh_token',
  'email',
  'phone',
  'SUPABASE_SECRET_KEY',
  // Payment and pickup secrets (P5 onward) and anything named like a key or a signature.
  'signature',
  'checksum',
  'secret',
  'apiKey',
  'api_key',
  'key_secret',
  'webhookSecret',
  'webhook_secret',
  'FAKE_GATEWAY_SECRET',
  'vpa',
  'pickupCode',
  'pickup_code',
  'qrPayload',
  'PICKUP_CODE_SECRET',
  'VAPID_PRIVATE_KEY',
  // A push subscription: the endpoint is a capability URL, p256dh its encryption key.
  'endpoint',
  'p256dh',
  'customerPhone',
  'customer_phone',
  // WhatsApp (P7-B.3a): who wrote (an id or a number), a link code and its hash, and the provider secrets.
  'waId',
  'wa_id',
  'whatsappId',
  'whatsapp_id',
  'senderPhone',
  'sender_phone',
  'from_user_id',
  // The name WhatsApp shows for a sender (P7-B.3b).
  'senderName',
  'sender_name',
  'linkCode',
  'code_hash',
  'WHATSAPP_ACCESS_TOKEN',
  'WHATSAPP_APP_SECRET',
  'WHATSAPP_VERIFY_TOKEN',
  // A phone code on its way through the Send SMS hook (P15 part 07), and the secret of that hook.
  'otp',
  'AUTH_SMS_HOOK_SECRET',
  'headers.authorization',
  '*.password',
  '*.token',
  '*.access_token',
  '*.refresh_token',
  '*.email',
  '*.phone',
  '*.SUPABASE_SECRET_KEY',
  '*.signature',
  '*.checksum',
  '*.secret',
  '*.apiKey',
  '*.api_key',
  '*.key_secret',
  '*.webhookSecret',
  '*.webhook_secret',
  '*.FAKE_GATEWAY_SECRET',
  '*.vpa',
  '*.pickupCode',
  '*.pickup_code',
  '*.qrPayload',
  '*.PICKUP_CODE_SECRET',
  '*.VAPID_PRIVATE_KEY',
  '*.endpoint',
  '*.p256dh',
  '*.customerPhone',
  '*.customer_phone',
  '*.waId',
  '*.wa_id',
  '*.whatsappId',
  '*.whatsapp_id',
  '*.senderPhone',
  '*.sender_phone',
  '*.from_user_id',
  '*.senderName',
  '*.sender_name',
  '*.linkCode',
  '*.code_hash',
  '*.WHATSAPP_ACCESS_TOKEN',
  '*.WHATSAPP_APP_SECRET',
  '*.WHATSAPP_VERIFY_TOKEN',
  '*.otp',
  '*.AUTH_SMS_HOOK_SECRET',
  '*.headers.authorization',
];

// Pretty only in local development: the image (NODE_ENV=production) has no pino-pretty and writes JSON lines even
// when it points at the local stack.
const pretty = env.APP_ENV === 'local' && env.NODE_ENV !== 'production';

// errWithCause keeps the whole chain (IntegrationError → undici TypeError → ECONNREFUSED) in one line.
export const LOG_SERIALIZERS = { err: pino.stdSerializers.errWithCause };

/** The one server logger. Level: LOG_LEVEL (see utils/env). Pretty in local dev, JSON lines everywhere else. */
export const logger = pino({
  level: env.LOG_LEVEL,
  base: { env: env.APP_ENV },
  redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
  serializers: LOG_SERIALIZERS,
  ...(pretty && {
    transport: {
      target: 'pino-pretty',
      options: { colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname,env' },
    },
  }),
});
