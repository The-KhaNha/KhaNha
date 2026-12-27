import type { Request, Response } from 'express';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as WebhookController from '../../src/controllers/webhook.controller';
import type * as Errors from '../../src/utils/errors';

// Security scan 27 December 2026, F11: a webhook for a provider with no keys here is a 404, not the 503 that logs at
// error and counts toward the 5xx alarms for any anonymous POST.
const gatewayFor = vi.hoisted(() => vi.fn());
vi.mock('../../src/integrations/payments', () => ({ gatewayFor }));
vi.mock('../../src/services/payment.service', () => ({ recordPaymentEvent: vi.fn() }));

let receiveWebhook: typeof WebhookController.receiveWebhook;
// The controller's own copy, after the reset, so instanceof holds.
let IntegrationError: typeof Errors.IntegrationError;
beforeAll(async () => {
  vi.resetModules();
  ({ receiveWebhook } = await import('../../src/controllers/webhook.controller.js'));
  ({ IntegrationError } = await import('../../src/utils/errors.js'));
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

describe('POST /api/webhooks/:provider for a provider with no keys', () => {
  it('answers 404', async () => {
    gatewayFor.mockImplementation(() => {
      throw new IntegrationError('cashfree', 'configure', false, { cause: new Error('no keys') });
    });
    await expect(call('cashfree')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('still passes any other gateway failure through', async () => {
    const outage = new IntegrationError('razorpay', 'verify', true, { cause: new Error('down') });
    gatewayFor.mockImplementation(() => {
      throw outage;
    });
    await expect(call('razorpay')).rejects.toBe(outage);
  });
});
