import { describe, expect, it } from 'vitest';
import {
  signStandardWebhook,
  verifyStandardWebhook,
  WEBHOOK_TOLERANCE_SECONDS,
} from '../../src/utils/standardWebhook';

// P15 part 07: Supabase Auth's Send SMS hook signs each call the Standard Webhooks way.
const SECRET = `v1,whsec_${Buffer.from('a-test-secret-of-thirty-two-byte').toString('base64')}`;
const OTHER = `v1,whsec_${Buffer.from('another-secret-of-thirty-two-byt').toString('base64')}`;
const NOW = 1_800_000_000;
const body = Buffer.from('{"sms":{"otp":"123456"}}');

const headersOf = (signed: Record<string, string>) => ({
  id: signed['webhook-id'],
  timestamp: signed['webhook-timestamp'],
  signature: signed['webhook-signature'],
});

describe('verifyStandardWebhook', () => {
  it('takes a call signed with the secret over this body', () => {
    const headers = headersOf(signStandardWebhook(body, SECRET, 'msg_1', NOW));
    expect(verifyStandardWebhook(body, headers, SECRET, NOW)).toBe(true);
  });

  it('takes one good signature among several (a secret being rotated)', () => {
    const good = headersOf(signStandardWebhook(body, SECRET, 'msg_1', NOW));
    const old = headersOf(signStandardWebhook(body, OTHER, 'msg_1', NOW));
    const headers = { ...good, signature: `${old.signature} ${good.signature}` };
    expect(verifyStandardWebhook(body, headers, SECRET, NOW)).toBe(true);
  });

  it('refuses another secret, another body, another id and a missing header', () => {
    const headers = headersOf(signStandardWebhook(body, OTHER, 'msg_1', NOW));
    expect(verifyStandardWebhook(body, headers, SECRET, NOW)).toBe(false);
    const signed = headersOf(signStandardWebhook(body, SECRET, 'msg_1', NOW));
    expect(verifyStandardWebhook(Buffer.from('{}'), signed, SECRET, NOW)).toBe(false);
    expect(verifyStandardWebhook(body, { ...signed, id: 'msg_2' }, SECRET, NOW)).toBe(false);
    expect(verifyStandardWebhook(body, { ...signed, signature: undefined }, SECRET, NOW)).toBe(
      false,
    );
    expect(verifyStandardWebhook(body, signed, undefined, NOW)).toBe(false);
  });

  it('refuses a call older or newer than the tolerance (a replay)', () => {
    const headers = headersOf(signStandardWebhook(body, SECRET, 'msg_1', NOW));
    expect(verifyStandardWebhook(body, headers, SECRET, NOW + WEBHOOK_TOLERANCE_SECONDS)).toBe(
      true,
    );
    expect(verifyStandardWebhook(body, headers, SECRET, NOW + WEBHOOK_TOLERANCE_SECONDS + 1)).toBe(
      false,
    );
    expect(verifyStandardWebhook(body, headers, SECRET, NOW - WEBHOOK_TOLERANCE_SECONDS - 1)).toBe(
      false,
    );
  });
});
