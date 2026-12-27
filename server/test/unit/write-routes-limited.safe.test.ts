import { describe, expect, it } from 'vitest';
import * as limits from '../../src/middleware/rateLimit';
import { createApp } from '../../src/app';

// Security scan 27 December 2026, F8: POST /me/push-subscriptions had no write limiter, so the flood limiter's 600 a
// minute per account was all that stood between one free account and a table that grows without end. Every route that
// writes carries one of the rate limiters, or is named here with the reason it needs none.
const UNLIMITED: Record<string, string> = {
  'post /whatsapp':
    "Meta's webhook: app.ts puts whatsappWebhookLimiter in front of it, and it checks the signature",
  'post /auth-sms': "Supabase Auth's SMS hook: signed (Standard Webhooks), called by Supabase only",
  '_all /whatsapp,/auth-sms': 'the signature-checking body parser of the two webhooks above',
  'post /:gatewayOrderId/:outcome':
    'the fake payment page: mounted only where PAYMENT_PROVIDER=fake, never production',
  'post /inbound':
    'the fake WhatsApp inbox: mounted only where WHATSAPP_PROVIDER=fake, never production',
  'post /quote': 'prices a cart and writes nothing; the flood limiter covers it',
  'post /claim':
    'a public 192-bit single-use token; the flood limiter covers it (cartHandoff.routes.ts)',
};

interface Layer {
  route?: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] };
  handle?: { stack?: Layer[] };
}

function unlimitedWrites(stack: Layer[], found: string[] = []): string[] {
  const limiterFns = new Set<unknown>(Object.values(limits).filter((v) => typeof v === 'function'));
  for (const layer of stack) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods).filter((m) => m !== 'get' && m !== 'head');
      if (methods.length === 0) continue;
      if (!layer.route.stack.some((l) => limiterFns.has(l.handle)))
        found.push(`${methods.join(',')} ${layer.route.path}`);
    } else if (layer.handle?.stack) unlimitedWrites(layer.handle.stack, found);
  }
  return found;
}

describe('rate limits on writes', () => {
  it('every write route carries a limiter, or is named with its reason', () => {
    const app = createApp() as unknown as { router: { stack: Layer[] } };
    const missing = unlimitedWrites(app.router.stack).filter((route) => !(route in UNLIMITED));
    expect(missing).toEqual([]);
  });
});
