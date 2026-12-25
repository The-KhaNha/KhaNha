import type { RequestHandler } from 'express';
import { ipKeyGenerator, rateLimit, type AugmentedRequest } from 'express-rate-limit';
import { env } from '../utils/env';
import { rateLimited } from '../utils/errors';
import { memoryLimit } from '../utils/memoryLimit';
import { verifyBearer } from './auth';

/**
 * Who a limit counts against. `user` is the signed-in account: `req.user` after requireAuth, or else the verified
 * bearer token (a forged or expired one does not count as an account), falling back to the address for an anonymous
 * request; `ip` is the address alone. The campus Wi-Fi puts hundreds of customers behind one address, so a signed-in
 * customer is always counted on their own (docs/CONFIGURATION.md).
 */
type RateLimitKey = 'user' | 'ip';

export interface RateLimitOptions {
  /** Named in the 429 log line (`limiter`). */
  name: string;
  /** The window in ms. */
  windowMs: number;
  /** Requests allowed per key per window. 0 turns the limiter off (a pass-through). */
  limit: number;
  keyBy: RateLimitKey;
}

/**
 * Fixed-window counters in this process's memory, one per key. A second API instance counts separately, which only
 * loosens the limit by the instance count. Answers 429 RATE_LIMITED through the error handler (envelope, log line)
 * with Retry-After and the draft-7 RateLimit headers.
 */
export function createRateLimiter({
  name,
  windowMs,
  limit,
  keyBy,
}: RateLimitOptions): RequestHandler {
  if (limit === 0) return (_req, _res, next) => next();
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: async (req) => {
      const address = `ip:${ipKeyGenerator(req.ip ?? '')}`;
      if (keyBy === 'ip') return address;
      if (req.user) return `user:${req.user.id}`;
      // Before requireAuth (the flood limiter on every /api request): the token itself. Unreachable JWKS or a bad
      // token counts against the address; requireAuth answers for it later.
      const { data } = await verifyBearer(req).catch(() => ({ data: null }));
      return data?.userClaims ? `user:${data.userClaims.id}` : address;
    },
    handler: (req, res, next, options) => {
      // The time left in this key's window, as the RateLimit header says, not the whole window: a client that honours
      // Retry-After would otherwise wait longer than it has to.
      const info = (req as AugmentedRequest).rateLimit;
      const resetTime = info?.resetTime;
      const seconds = resetTime
        ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
        : Math.ceil(options.windowMs / 1000);
      res.set('Retry-After', String(seconds));
      const keyedBy = info?.key.startsWith('user:') ? 'user' : 'ip';
      // `used` counts this request too, so the first refusal in the window is the one just past the limit.
      next(rateLimited(name, keyedBy, seconds, !info || info.used === info.limit + 1));
    },
  });
}

/**
 * Every /api request: a flood guard, not a fairness rule (RATE_LIMIT_IP_MAX). A signed-in caller has their own count,
 * so a campus of customers behind one address does not share one; anonymous traffic is counted per address.
 */
export const floodLimiter = createRateLimiter({
  name: 'flood',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_IP_MAX,
  keyBy: 'user',
});

/**
 * Meta's WhatsApp webhook, per address (RATE_LIMIT_WHATSAPP_WEBHOOK_MAX): in place of the flood guard, with a ceiling
 * far above what Meta's small pool of addresses sends (a 429 makes Meta back off for hours), so one address still
 * cannot push unlimited unsigned bodies at it.
 */
export const whatsappWebhookLimiter = createRateLimiter({
  name: 'whatsapp-webhook',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_WHATSAPP_WEBHOOK_MAX,
  keyBy: 'ip',
});

/** Writes by a signed-in account: placing orders, moving them, saving settings (RATE_LIMIT_WRITE_MAX). */
export const writeLimiter = createRateLimiter({
  name: 'write',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_WRITE_MAX,
  keyBy: 'user',
});

/** Account creation, by address: there is no user yet (RATE_LIMIT_REGISTER_MAX). */
export const registerLimiter = createRateLimiter({
  name: 'register',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_REGISTER_MAX,
  keyBy: 'ip',
});

/**
 * Browser error reports, by address: they arrive before sign-in too (RATE_LIMIT_CLIENT_ERRORS_MAX). Counts requests,
 * each carrying at most five reports.
 */
export const clientErrorLimiter = createRateLimiter({
  name: 'clientErrors',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_CLIENT_ERRORS_MAX,
  keyBy: 'ip',
});

/**
 * Invite acceptance, per signed-in user (RATE_LIMIT_INVITE_ACCEPT_MAX): every wrong token is the same 404, and this
 * keeps guessing at one slow enough to be pointless on top of the token's 256 bits.
 */
export const inviteAcceptLimiter = createRateLimiter({
  name: 'inviteAccept',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_INVITE_ACCEPT_MAX,
  keyBy: 'user',
});

/** Photo uploads started, per signed-in account (RATE_LIMIT_UPLOAD_MAX): each may be 8 MB of storage. */
export const uploadLimiter = createRateLimiter({
  name: 'upload',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_UPLOAD_MAX,
  keyBy: 'user',
});

/**
 * Pickup code checks, per signed-in staff account (RATE_LIMIT_PICKUP_VERIFY_MAX): each check is a guess at six
 * digits, so this, the per-order lockout and the one answer for every miss are what make guessing pointless.
 */
export const pickupVerifyLimiter = createRateLimiter({
  name: 'pickupVerify',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_PICKUP_VERIFY_MAX,
  keyBy: 'user',
});

/**
 * Payment webhooks, per address (RATE_LIMIT_WEBHOOK_MAX): mounted ahead of the flood limiter, which a provider's
 * deliveries must never share with the app's own traffic. A refused delivery is retried by the provider, and the
 * reconciler covers one that never arrives.
 */
export const webhookLimiter = createRateLimiter({
  name: 'webhook',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_WEBHOOK_MAX,
  keyBy: 'ip',
});

/**
 * Email codes checked, per signed-in account (RATE_LIMIT_EMAIL_CODE_MAX): the server checks them with Supabase Auth
 * from one address, so all accounts draw on that address's budget (services/auth.service.ts checkEmailCode).
 */
export const emailCodeLimiter = createRateLimiter({
  name: 'email-code',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_EMAIL_CODE_MAX,
  keyBy: 'user',
});

/**
 * The same checks per hour (RATE_LIMIT_EMAIL_CODE_HOURLY_MAX, security scan F5): the window above alone let two free
 * accounts spend that shared budget every few minutes and block every account's code.
 */
export const emailCodeHourlyLimiter = createRateLimiter({
  name: 'email-code-hourly',
  windowMs: 60 * 60 * 1000,
  limit: env.RATE_LIMIT_EMAIL_CODE_HOURLY_MAX,
  keyBy: 'user',
});

/** Complaints written, per signed-in account (RATE_LIMIT_COMPLAINT_MAX), to a store and to the officer together. */
export const complaintLimiter = createRateLimiter({
  name: 'complaint',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_COMPLAINT_MAX,
  keyBy: 'user',
});

/** Reviews written or changed, per signed-in account (RATE_LIMIT_REVIEW_MAX). */
export const reviewLimiter = createRateLimiter({
  name: 'review',
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_REVIEW_MAX,
  keyBy: 'user',
});

/**
 * Inbound WhatsApp messages, per sender (RATE_LIMIT_WHATSAPP_INBOUND_MAX). The webhook always answers Meta 200 (any
 * other answer is retried for days), so this is not a middleware: the webhook asks it per message, after the signature
 * checked out, and a message over the limit is dropped before it is stored. express-rate-limit's own counter, keyed by
 * the sender's id.
 */
export const whatsappInboundLimiter = (limit = env.RATE_LIMIT_WHATSAPP_INBOUND_MAX) =>
  memoryLimit('wa', limit);

export const whatsappInboundAllowed = whatsappInboundLimiter();
