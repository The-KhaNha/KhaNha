import 'dotenv/config';
import { z } from 'zod';

const seedPassword = (name: string) =>
  z.string().min(12, `${name} must be at least 12 characters.`).optional();

/**
 * The media store for an environment: the setting, or `local` on a developer's machine and `s3` elsewhere. null:
 * refused (`local` in production, where photos must outlive the container).
 */
export function resolveMediaStorage(
  appEnv: 'local' | 'staging' | 'production',
  setting: 's3' | 'local' | undefined,
): 's3' | 'local' {
  return setting ?? (appEnv === 'local' ? 'local' : 's3');
}

/**
 * The secrets a developer's machine uses when none is set: published (here and in supabase/config.toml), so each is
 * safe only where nothing real can be reached with it. Anywhere but APP_ENV=local, each must be set, and never to its
 * published value (secret scanning flagged the SMS hook's, 22 December 2026).
 */
export const LOCAL_DEFAULTS = {
  FAKE_GATEWAY_SECRET: 'local-fake-gateway-secret',
  WHATSAPP_APP_SECRET: 'local-whatsapp-app-secret',
  WHATSAPP_VERIFY_TOKEN: 'local-whatsapp-verify-token',
  // The local stack's supabase/config.toml signs the Send SMS hook with it.
  AUTH_SMS_HOOK_SECRET: 'v1,whsec_bG9jYWwtYXV0aC1zbXMtaG9vay1zZWNyZXQta2V5ISE=',
  PICKUP_CODE_SECRET: 'local-pickup-code-secret-0123456789abcdef',
} as const;

const localDefault = (appEnv: string, key: keyof typeof LOCAL_DEFAULTS) =>
  appEnv === 'local' ? LOCAL_DEFAULTS[key] : undefined;

const envSchema = z
  .object({
    /** Which Supabase project this process talks to. `pnpm run seed` refuses to wipe `production`. */
    APP_ENV: z.enum(
      ['local', 'staging', 'production'],
      'APP_ENV must be one of local, staging, production.',
    ),
    // An env value is a string or missing, so the only type failure is a missing one.
    SUPABASE_URL: z
      .string('SUPABASE_URL is required (Project Settings → API, e.g. https://<ref>.supabase.co).')
      .url('SUPABASE_URL must be a URL such as https://<ref>.supabase.co.'),
    // The server reads and writes every table with the secret key; RLS keeps the publishable key out of all of them.
    SUPABASE_SECRET_KEY: z
      .string('SUPABASE_SECRET_KEY is required (Project Settings → API Keys → Secret keys).')
      .startsWith(
        'sb_secret_',
        'SUPABASE_SECRET_KEY must be a new-format secret key (sb_secret_...), not a legacy JWT key.',
      ),
    /** `production` in the API image (Dockerfile), where dev dependencies such as pino-pretty are not installed. */
    NODE_ENV: z.string().optional(),
    // Where to fetch the token signing keys, when SUPABASE_URL cannot be used for it. @supabase/server derives the JWKS
    // URL from SUPABASE_URL but accepts plain http only for localhost, so a container reaching the local stack at
    // http://host.docker.internal:54321 must name it here (compose.yaml does). Unset: derived from SUPABASE_URL.
    SUPABASE_JWKS_URL: z.string().url('SUPABASE_JWKS_URL must be a URL.').optional(),
    // Days a sign-in survives without use. Must equal auth.sessions.inactivity_timeout (168h) in
    // supabase/config.toml (hosted Supabase Free has no such setting: docs/adr/011-free-tiers.md); the client reads it
    // from GET /api/config.
    SESSION_IDLE_DAYS: z.coerce.number().int().min(1).max(90).default(7),
    PORT: z.coerce.number().int().positive().default(8000),
    /** The worker process's GET /health (src/worker.ts); the API never listens on it. */
    WORKER_HEALTH_PORT: z.coerce.number().int().positive().default(8001),
    /** The reconciler process's GET /health (src/reconciler.ts): its own, so both run side by side on one machine. */
    RECONCILER_HEALTH_PORT: z.coerce.number().int().positive().default(8002),
    /** The "Process metrics" line's period (utils/processMetrics.ts); CloudWatch's alarms read one line per period. */
    PROCESS_METRICS_LOG_MS: z.coerce.number().int().min(10_000).max(3_600_000).default(300_000),
    /** How long public reads (menu, store, site settings) stay in the per-process cache. 0 turns it off. */
    PUBLIC_READ_TTL_MS: z.coerce.number().int().min(0).max(600_000).default(10_000),
    // Proxies in front of the API whose X-Forwarded-For Express should trust (compose's nginx: 1). 0 trusts none, so
    // req.ip is the socket peer and a client cannot spoof its address.
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
    // Rate limits (middleware/rateLimit.ts), per fixed window. The campus Wi-Fi puts many customers behind one
    // address, so the per-address limits are flood guards only; the per-user write limit is the real one. 0 = off.
    RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
    RATE_LIMIT_IP_MAX: z.coerce.number().int().min(0).default(600),
    RATE_LIMIT_WRITE_MAX: z.coerce.number().int().min(0).default(30),
    RATE_LIMIT_REGISTER_MAX: z.coerce.number().int().min(0).default(10),
    RATE_LIMIT_CLIENT_ERRORS_MAX: z.coerce.number().int().min(0).default(30),
    RATE_LIMIT_INVITE_ACCEPT_MAX: z.coerce.number().int().min(0).default(10),
    /** Photo uploads started per signed-in account per window (P3.3). */
    RATE_LIMIT_UPLOAD_MAX: z.coerce.number().int().min(0).default(20),
    /** Pickup code checks per signed-in account per window (P6.2): each is a guess at six digits. */
    RATE_LIMIT_PICKUP_VERIFY_MAX: z.coerce.number().int().min(0).default(30),
    /**
     * Email codes checked per signed-in account per window (P15 part 03). The server checks each with Supabase Auth from
     * its own address, so every account shares Supabase's per-address budget for code checks: one account must not
     * spend it for everyone.
     */
    RATE_LIMIT_EMAIL_CODE_MAX: z.coerce.number().int().min(0).default(3),
    /**
     * Email codes checked per signed-in account per hour (security scan F5): with RATE_LIMIT_EMAIL_CODE_MAX alone, two
     * free accounts could spend Supabase's shared budget for code checks every few minutes and block everyone's.
     */
    RATE_LIMIT_EMAIL_CODE_HOURLY_MAX: z.coerce.number().int().min(0).default(10),
    /**
     * Phone codes the Send SMS hook sends in a day (security scan F3, F8): to one account, to one number, and in all.
     * Each is a billed WhatsApp template from the platform's number, and Supabase Auth's own limits leave one account
     * free to send all day to any number.
     */
    RATE_LIMIT_PHONE_CODE_USER_MAX: z.coerce.number().int().min(1).default(5),
    RATE_LIMIT_PHONE_CODE_NUMBER_MAX: z.coerce.number().int().min(1).default(5),
    RATE_LIMIT_PHONE_CODE_DAILY_MAX: z.coerce.number().int().min(1).default(300),
    /**
     * Country calling codes the Send SMS hook sends to, comma-separated (security scan F3): the schema takes any 10-15
     * digits, and a billed template to a premium number abroad is the costliest send of all.
     */
    PHONE_CODE_COUNTRY_CODES: z
      .string()
      .default('91')
      .transform((v) => v.split(',').map((c) => c.trim()))
      .pipe(
        z
          .array(
            z
              .string()
              .regex(
                /^[1-9][0-9]{0,2}$/,
                'PHONE_CODE_COUNTRY_CODES must be calling codes, such as 91.',
              ),
          )
          .min(1),
      ),
    /** Complaints written per signed-in account per window (P7-B.7): each one is a person's work to read. */
    RATE_LIMIT_COMPLAINT_MAX: z.coerce.number().int().min(0).default(5),
    RATE_LIMIT_REVIEW_MAX: z.coerce.number().int().min(0).default(10),
    /**
     * Payment webhooks per address per window (P5.4). A provider's burst stays far below it; one address flooding the
     * route is refused. The work per request is bounded anyway (256 KB, the signature checked before anything is kept).
     */
    RATE_LIMIT_WEBHOOK_MAX: z.coerce.number().int().min(0).default(600),
    /**
     * Derives each order's 6-digit pickup code (P6.2, utils/pickupCode.ts). Unset outside local: pickup codes are off
     * (no code is shown, and staff hand over by name and token). Rotating it changes every code on screen.
     */
    PICKUP_CODE_SECRET: z
      .string()
      .min(32, 'PICKUP_CODE_SECRET must be at least 32 characters.')
      .optional(),
    /**
     * Web Push (P6.3, integrations/push/): the VAPID key pair (`pnpm exec web-push generate-vapid-keys`) and a contact for
     * the push services, `mailto:` or `https:`. All three or none; with none, nothing is pushed and the in-app
     * notifications still work. The private key is a secret: never in the client, never in a log.
     */
    VAPID_PUBLIC_KEY: z.string().min(1).optional(),
    VAPID_PRIVATE_KEY: z.string().min(1).optional(),
    VAPID_SUBJECT: z
      .string()
      .regex(/^(mailto:|https:\/\/)\S+$/, 'VAPID_SUBJECT must be a mailto: or https:// URL.')
      .optional(),
    /**
     * Where uploaded photos live (P3.3): `s3` (S3 behind CloudFront, ADR-006) or `local`, a folder on this machine for
     * development. Unset: `local` when APP_ENV is local, else `s3`. `local` is refused in production.
     */
    MEDIA_STORAGE: z.enum(['s3', 'local'], 'MEDIA_STORAGE must be s3 or local.').optional(),
    /** The folder `local` media lives in (created on first write). */
    MEDIA_LOCAL_DIR: z.string().min(1).default('.media'),
    /** The `s3` store's bucket. Unset: every media call is a 503 (the API still starts). */
    MEDIA_BUCKET: z.string().min(1).optional(),
    /** The bucket's region; ignored by RustFS. */
    AWS_REGION: z.string().min(1).default('ap-south-1'),
    /** An S3-compatible server instead of AWS (RustFS in compose and CI). Unset on AWS. */
    MEDIA_S3_ENDPOINT: z.string().url('MEDIA_S3_ENDPOINT must be a URL.').optional(),
    /** The browser's view of MEDIA_S3_ENDPOINT when it differs from the API's (compose). */
    MEDIA_UPLOAD_ORIGIN: z.string().url('MEDIA_UPLOAD_ORIGIN must be a URL.').optional(),
    /**
     * Which payment provider new checkouts use (P5.1): `fake` (a provider of our own, for local, CI and staging) or
     * `none` (no provider: every checkout is 409 PAYMENTS_NOT_ENABLED). Unset: `none` in production, else `fake`.
     * `fake` is refused in production. `razorpay` is the provider (P5 go-live): live keys (`rzp_live_…`) in
     * production, test keys everywhere else; real money then reaches only stores with the `real_payments` flag
     * (`takesRealMoney`). Razorpay is interim: `cashfree` is the planned provider (docs/PAYMENTS.md "Razorpay now,
     * Cashfree later"), refused in production until its settlement report is built.
     */
    PAYMENT_PROVIDER: z
      .enum(
        ['none', 'fake', 'cashfree', 'razorpay'],
        'PAYMENT_PROVIDER must be none, fake, cashfree or razorpay.',
      )
      .optional(),
    /** Cashfree's Payment Gateway keys (P4 step 5): its test environment's App ID and Secret Key. Secrets: never logged. */
    CASHFREE_APP_ID: z.string().min(1).optional(),
    CASHFREE_SECRET_KEY: z.string().min(1).optional(),
    /**
     * Which Cashfree environment the keys belong to. Tied to APP_ENV below (the user, 22 December 2026): `sandbox`
     * wherever APP_ENV is local or staging, `production` only in production, which refuses the provider until G1.
     */
    CASHFREE_ENV: z
      .enum(['sandbox', 'production'], 'CASHFREE_ENV must be sandbox or production.')
      .default('sandbox'),
    /**
     * Razorpay's API key (test mode: the key decides, one base URL) and its webhook secret, set in the dashboard beside
     * the webhook URL (P4 step 5). Secrets, apart from the key id, which Checkout.js is given: never logged.
     */
    // Test keys on a laptop and on staging, live keys only in production (tied to APP_ENV below).
    RAZORPAY_KEY_ID: z
      .string()
      .regex(
        /^rzp_(test|live)_/,
        'RAZORPAY_KEY_ID must be a Razorpay key (rzp_test_… or rzp_live_…).',
      )
      .optional(),
    RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
    RAZORPAY_WEBHOOK_SECRET: z.string().min(1).optional(),
    /** Signs the fake provider's webhooks. Unset outside local: the fake signs nothing and accepts no webhook. */
    FAKE_GATEWAY_SECRET: z
      .string()
      .min(16, 'FAKE_GATEWAY_SECRET must be at least 16 characters.')
      .optional(),
    /**
     * WhatsApp (P7-B.3a, integrations/whatsapp/, ADR-013): `meta` (Meta's Cloud API), `fake` (in memory, for local, CI
     * and staging) or `none` (no WhatsApp: the webhook is 404 and nothing is sent). Unset: `none` in production, else
     * `fake`. `fake` is refused in production.
     */
    WHATSAPP_PROVIDER: z
      .enum(['none', 'fake', 'meta'], 'WHATSAPP_PROVIDER must be none, fake or meta.')
      .optional(),
    /** The system user's token for the platform's business account: sends from every café's number. A secret. */
    WHATSAPP_ACCESS_TOKEN: z.string().min(1).optional(),
    /** The Meta app's secret: the key of each webhook's X-Hub-Signature-256. A secret. */
    WHATSAPP_APP_SECRET: z
      .string()
      .min(16, 'WHATSAPP_APP_SECRET must be at least 16 characters.')
      .optional(),
    /** The string typed into the app's webhook settings, which Meta echoes when it verifies the webhook. */
    WHATSAPP_VERIFY_TOKEN: z
      .string()
      .min(16, 'WHATSAPP_VERIFY_TOKEN must be at least 16 characters.')
      .optional(),
    /**
     * Meta's id of the platform's own WhatsApp number (P15 part 07): phone codes go from it, not from a café's. Unset:
     * no code can be sent (the Send SMS hook answers 409 WHATSAPP_NOT_AVAILABLE and Supabase Auth reports the failure).
     */
    WHATSAPP_PLATFORM_PHONE_NUMBER_ID: z
      .string()
      .regex(
        /^\d{1,32}$/,
        'WHATSAPP_PLATFORM_PHONE_NUMBER_ID is the digits Meta shows for the number.',
      )
      .optional(),
    /**
     * The platform number itself, with its country code (P16 PR 03): the KhaNha number's chat links (`wa.me/<it>`)
     * for cafés on it. Unset: those cafés offer no chat link and their link codes are refused (409).
     */
    WHATSAPP_PLATFORM_NUMBER: z
      .string()
      .regex(
        /^\d{10,15}$/,
        'WHATSAPP_PLATFORM_NUMBER is the number with its country code, digits only.',
      )
      .optional(),
    /**
     * The Send SMS hook's secret as Supabase shows it (`v1,whsec_<base64>`): the key of each call's Standard Webhooks
     * signature (P15 part 07). A secret. Unset locally: the published value supabase/config.toml uses.
     */
    AUTH_SMS_HOOK_SECRET: z
      .string()
      .regex(
        /^v1,whsec_[A-Za-z0-9+/=]{16,}$/,
        'AUTH_SMS_HOOK_SECRET must look like v1,whsec_<base64>.',
      )
      .optional(),
    /** Inbound WhatsApp messages handled per sender per window (P7-B.3a); the rest are dropped. */
    RATE_LIMIT_WHATSAPP_INBOUND_MAX: z.coerce.number().int().min(0).default(30),
    // Per address on Meta's webhook, kept apart from RATE_LIMIT_IP_MAX: Meta delivers from a small pool of addresses.
    RATE_LIMIT_WHATSAPP_WEBHOOK_MAX: z.coerce.number().int().min(0).default(6000),
    /**
     * The origins CORS allows, comma-separated (P8 PR 05b): production's three hosts each keep their own sign-in, so
     * each is its own origin. One URL is a list of one.
     */
    CLIENT_ORIGIN: z
      .string()
      .default('http://localhost:5173')
      .transform((v) => v.split(',').map((o) => o.trim()))
      .pipe(
        z
          .array(
            z
              .url(
                'CLIENT_ORIGIN must be a URL such as http://localhost:5173, or a comma-separated list.',
              )
              // cors() compares the browser's Origin exactly, so a path or a trailing slash would never match. (A
              // value that is no URL at all is reported by .url() above.)
              .refine((o) => !URL.canParse(o) || new URL(o).origin === o, {
                message: 'CLIENT_ORIGIN entries must be origins: no path and no trailing slash.',
              }),
          )
          .min(1),
      ),
    /**
     * Whether an admin's powers need a second factor (P7.4a PR 04): an ADMIN whose access token is not `aal2` (no TOTP
     * code this sign-in) acts as a customer, and admin routes answer 403 MFA_REQUIRED. Refused off in production.
     */
    ADMIN_MFA_REQUIRED: z
      .enum(['true', 'false'], 'ADMIN_MFA_REQUIRED must be true or false.')
      .default('true')
      .transform((v) => v === 'true'),
    /** The commit this build came from (image build arg); reported by GET /api/health. */
    GIT_COMMIT: z.string().min(1).default('unknown'),
    // Must exceed the load balancer's idle timeout (60 s on an ALB), or Node closes a kept-alive connection the
    // balancer is about to reuse and the next request fails with a 502.
    KEEP_ALIVE_TIMEOUT_MS: z.coerce.number().int().positive().default(65_000),
    /** Minimum level written by utils/logger. Unset: debug on local, info on staging and production. */
    LOG_LEVEL: z
      .enum(
        ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
        'LOG_LEVEL must be one of fatal, error, warn, info, debug, trace, silent.',
      )
      .optional(),
    // The demo accounts' passwords on staging (local uses the ones published in README.md). Only scripts/seed.ts
    // reads them, and it refuses to seed staging without all four; the API server never needs them.
    SEED_STAFF_PASSWORD: seedPassword('SEED_STAFF_PASSWORD'),
    SEED_ADMIN_PASSWORD: seedPassword('SEED_ADMIN_PASSWORD'),
    SEED_CUSTOMER_PASSWORD: seedPassword('SEED_CUSTOMER_PASSWORD'),
    SEED_OWNER_PASSWORD: seedPassword('SEED_OWNER_PASSWORD'),
  })
  .refine(
    (env) =>
      env.PAYMENT_PROVIDER !== 'cashfree' ||
      Boolean(env.CASHFREE_APP_ID && env.CASHFREE_SECRET_KEY),
    {
      message: 'PAYMENT_PROVIDER=cashfree needs CASHFREE_APP_ID and CASHFREE_SECRET_KEY.',
      path: ['CASHFREE_APP_ID'],
    },
  )
  .refine(
    (env) =>
      env.PAYMENT_PROVIDER !== 'razorpay' ||
      Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET),
    {
      message:
        'PAYMENT_PROVIDER=razorpay needs RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET.',
      path: ['RAZORPAY_KEY_ID'],
    },
  )
  // Staging is always test mode and production always live (the user, 22 December 2026): a test key in production
  // would take no real money, a live one on staging or a laptop would. Checked for the provider in use: a laptop's
  // test keys must not stop `pnpm run seed --production`, which loads the same server/.env.
  .refine(
    (env) =>
      env.PAYMENT_PROVIDER !== 'razorpay' ||
      !env.RAZORPAY_KEY_ID ||
      env.RAZORPAY_KEY_ID.startsWith(env.APP_ENV === 'production' ? 'rzp_live_' : 'rzp_test_'),
    {
      message:
        'RAZORPAY_KEY_ID must be a live key (rzp_live_…) in production and a test key (rzp_test_…) everywhere else.',
      path: ['RAZORPAY_KEY_ID'],
    },
  )
  .refine(
    (env) =>
      env.PAYMENT_PROVIDER !== 'cashfree' ||
      env.CASHFREE_ENV === (env.APP_ENV === 'production' ? 'production' : 'sandbox'),
    {
      message: 'CASHFREE_ENV must be production in production and sandbox everywhere else.',
      path: ['CASHFREE_ENV'],
    },
  )
  .refine(
    (env) =>
      new Set([env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY, env.VAPID_SUBJECT].map(Boolean))
        .size === 1,
    {
      message: 'Set all three of VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT, or none.',
      path: ['VAPID_PUBLIC_KEY'],
    },
  )
  .refine(
    (env) =>
      env.WHATSAPP_PROVIDER !== 'meta' ||
      Boolean(env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_APP_SECRET && env.WHATSAPP_VERIFY_TOKEN),
    {
      message:
        'WHATSAPP_PROVIDER=meta needs WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET and WHATSAPP_VERIFY_TOKEN.',
      path: ['WHATSAPP_PROVIDER'],
    },
  )
  .superRefine((env, ctx) => {
    if (env.APP_ENV === 'local') return;
    for (const [key, value] of Object.entries(LOCAL_DEFAULTS))
      if (env[key as keyof typeof LOCAL_DEFAULTS] === value)
        ctx.addIssue({
          code: 'custom',
          message: `${key} is the published local value: set a secret of its own on ${env.APP_ENV}.`,
          path: [key],
        });
  })
  .transform((env) => ({
    ...env,
    LOG_LEVEL: env.LOG_LEVEL ?? (env.APP_ENV === 'local' ? 'debug' : 'info'),
    MEDIA_STORAGE: resolveMediaStorage(env.APP_ENV, env.MEDIA_STORAGE),
    PAYMENT_PROVIDER: env.PAYMENT_PROVIDER ?? (env.APP_ENV === 'production' ? 'none' : 'fake'),
    FAKE_GATEWAY_SECRET:
      env.FAKE_GATEWAY_SECRET ?? localDefault(env.APP_ENV, 'FAKE_GATEWAY_SECRET'),
    WHATSAPP_PROVIDER: env.WHATSAPP_PROVIDER ?? (env.APP_ENV === 'production' ? 'none' : 'fake'),
    WHATSAPP_APP_SECRET:
      env.WHATSAPP_APP_SECRET ?? localDefault(env.APP_ENV, 'WHATSAPP_APP_SECRET'),
    WHATSAPP_VERIFY_TOKEN:
      env.WHATSAPP_VERIFY_TOKEN ?? localDefault(env.APP_ENV, 'WHATSAPP_VERIFY_TOKEN'),
    AUTH_SMS_HOOK_SECRET:
      env.AUTH_SMS_HOOK_SECRET ?? localDefault(env.APP_ENV, 'AUTH_SMS_HOOK_SECRET'),
    WHATSAPP_PLATFORM_PHONE_NUMBER_ID:
      env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID ??
      (env.APP_ENV === 'local' ? '100000000000001' : undefined),
    WHATSAPP_PLATFORM_NUMBER:
      env.WHATSAPP_PLATFORM_NUMBER ?? (env.APP_ENV === 'local' ? '910000000001' : undefined),
    PICKUP_CODE_SECRET: env.PICKUP_CODE_SECRET ?? localDefault(env.APP_ENV, 'PICKUP_CODE_SECRET'),
  }));

type Env = z.infer<typeof envSchema>;

export type EnvParse = { ok: true; env: Env } | { ok: false; problems: string };

/** The whole parse, from a plain object: what loadEnv reads from process.env and what tests feed directly. */
export function parseEnv(source: Record<string, string | undefined>): EnvParse {
  // A blank value (`RATE_LIMIT_IP_MAX=` in .env or a host's settings) means unset. Coerced as is it would be 0, which
  // silently turns a rate limit or the read cache off instead of falling back to its default.
  const set = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value?.trim() !== ''),
  );
  const result = envSchema.safeParse(set);
  if (result.success) return { ok: true, env: result.data };
  return {
    ok: false,
    problems: result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n'),
  };
}

function loadEnv(): Env {
  const parsed = parseEnv(process.env);
  if (parsed.ok) return parsed.env;
  // The logger is configured from this env, so it cannot report that the env is broken.
  process.stderr.write(
    `Invalid environment configuration. Check server/.env (see .env.example):\n${parsed.problems}\n`,
  );
  process.exit(1);
}

export const env = loadEnv();

/**
 * What a production API or worker must not start without (P8). Checked by the serving processes only, not by the
 * schema: `pnpm run seed --production` runs from a laptop with APP_ENV=production, a localhost origin and no commit.
 */
export function productionProblems(
  e: Pick<
    Env,
    | 'APP_ENV'
    | 'CLIENT_ORIGIN'
    | 'GIT_COMMIT'
    | 'TRUST_PROXY_HOPS'
    | 'MEDIA_STORAGE'
    | 'PAYMENT_PROVIDER'
    | 'ADMIN_MFA_REQUIRED'
    | 'WHATSAPP_PROVIDER'
  >,
): string[] {
  if (e.APP_ENV !== 'production') return [];
  const problems: string[] = [];
  if (!e.CLIENT_ORIGIN.every((o) => o.startsWith('https://')))
    problems.push('CLIENT_ORIGIN must be https in production (every CloudFront host).');
  if (e.GIT_COMMIT === 'unknown')
    problems.push(
      'GIT_COMMIT must be set in production (the image build arg), or /api/health cannot name the release.',
    );
  if (e.TRUST_PROXY_HOPS < 1)
    problems.push(
      "TRUST_PROXY_HOPS must be at least 1 in production, or every request shares the proxy's address in the rate limits.",
    );
  if (e.MEDIA_STORAGE === 'local')
    problems.push('MEDIA_STORAGE=local is for development: production stores photos in S3.');
  if (!e.ADMIN_MFA_REQUIRED)
    problems.push(
      'ADMIN_MFA_REQUIRED=false lets a leaked admin password alone change the whole site: production needs it on.',
    );
  if (e.PAYMENT_PROVIDER === 'cashfree')
    problems.push(
      'PAYMENT_PROVIDER=cashfree is refused in production: ADR-003 makes Razorpay the interim provider, and Cashfree waits for its completed adapter.',
    );
  if (e.PAYMENT_PROVIDER === 'fake')
    problems.push(
      'PAYMENT_PROVIDER=fake marks orders paid with no money: production uses a real provider or none.',
    );
  if (e.WHATSAPP_PROVIDER === 'fake')
    problems.push(
      'WHATSAPP_PROVIDER=fake sends no message and lets anyone with the published secret post to the webhook: production uses meta or none.',
    );
  return problems;
}

/** Called first by server.ts and worker.ts: a production process with an unsafe environment never starts. */
export function refuseUnsafeProduction(): void {
  const problems = productionProblems(env);
  if (problems.length === 0) return;
  process.stderr.write(
    `Refusing to start in production:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`,
  );
  process.exit(1);
}
