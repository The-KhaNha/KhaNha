// gatewayFor refuses an adapter whose mode does not match the environment, for any provider a payment names, not only
// the selected one (the env check covers that one): staging is always test mode, production always live.
import { afterEach, describe, expect, it } from 'vitest';
import { gatewayFor } from '../../src/integrations/payments';
import { env } from '../../src/utils/env';
import { IntegrationError } from '../../src/utils/errors';

const saved = { ...env };
afterEach(() => Object.assign(env, saved));

describe('gatewayFor and the environment mode', () => {
  it.each([
    ['cashfree', { APP_ENV: 'staging', CASHFREE_ENV: 'production' }],
    ['cashfree', { APP_ENV: 'production', CASHFREE_ENV: 'sandbox' }],
    ['razorpay', { APP_ENV: 'staging', RAZORPAY_KEY_ID: 'rzp_live_0123456789abcd' }],
    ['razorpay', { APP_ENV: 'production', RAZORPAY_KEY_ID: 'rzp_test_0123456789abcd' }],
  ] as const)(
    'refuses %s in the wrong mode (%o), whichever provider is selected',
    (provider, mode) => {
      Object.assign(env, {
        PAYMENT_PROVIDER: 'fake',
        CASHFREE_APP_ID: 'app',
        CASHFREE_SECRET_KEY: 'cashfree-secret',
        RAZORPAY_KEY_SECRET: 'razorpay-secret',
        RAZORPAY_WEBHOOK_SECRET: 'razorpay-webhook-secret',
        ...mode,
      });
      expect(() => gatewayFor(provider)).toThrow(IntegrationError);
    },
  );
});
