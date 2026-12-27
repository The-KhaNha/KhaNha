import type { Request, Response } from 'express';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as WebhookController from '../../src/controllers/webhook.controller';

// Security scan 27 December 2026, F11: a webhook for a provider with no keys here is a 404, not the 503 that logs at
// error and counts toward the 5xx alarms for any anonymous POST. Keys present but wrong for the environment still fail
// loudly (CodeRabbit on #398).
const keys = vi.hoisted(() => ({
  cashfree: null as object | null,
  razorpay: null as object | null,
}));
const gatewayFor = vi.hoisted(() => vi.fn());
vi.mock('../../src/integrations/payments', () => ({ gatewayFor }));
vi.mock('../../src/integrations/payments/cashfree', () => ({
  cashfreeConfigFromEnv: () => keys.cashfree,
}));
vi.mock('../../src/integrations/payments/razorpay', () => ({
  razorpayConfigFromEnv: () => keys.razorpay,
}));
vi.mock('../../src/services/payment.service', () => ({ recordPaymentEvent: vi.fn() }));

let receiveWebhook: typeof WebhookController.receiveWebhook;
beforeAll(async () => {
  vi.resetModules();
  ({ receiveWebhook } = await import('../../src/controllers/webhook.controller.js'));
});
beforeEach(() => {
  keys.cashfree = null;
  keys.razorpay = null;
  gatewayFor.mockReset();
});

const call = (provider: string) =>
  receiveWebhook(
    {
      params: { provider },
      body: Buffer.from('{}'),
      headers: {},
      log: { warn: vi.fn(), info: vi.fn() },
    } as unknown as Request,
    { json: vi.fn() } as unknown as Response,
  );

describe('POST /api/webhooks/:provider', () => {
  it.each(['cashfree', 'razorpay'])(
    'answers 404 for %s with no keys, never reaching it',
    async (provider) => {
      await expect(call(provider)).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(gatewayFor).not.toHaveBeenCalled();
    },
  );

  it('passes a configuration failure through when the keys are there (wrong mode for this environment)', async () => {
    keys.razorpay = { keyId: 'rzp_test_x' };
    const wrongMode = new Error('razorpay configure failed');
    gatewayFor.mockImplementation(() => {
      throw wrongMode;
    });
    await expect(call('razorpay')).rejects.toBe(wrongMode);
  });
});
