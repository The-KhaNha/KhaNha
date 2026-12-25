import { env } from '../../utils/env';
import { IntegrationError, paymentsNotEnabled } from '../../utils/errors';
import { cashfreeConfigFromEnv, cashfreeGateway } from './cashfree';
import { fakeGateway } from './fake';
import { razorpayConfigFromEnv, razorpayGateway } from './razorpay';
import type { PaymentGateway, PaymentProvider } from './port';

let fake: PaymentGateway | null = null;
let cashfree: PaymentGateway | null = null;
let razorpay: PaymentGateway | null = null;

/**
 * Staging is always test mode and production always live (the user, 22 December 2026). utils/env checks it for the
 * selected provider only (a laptop's test keys must not stop `seed --production`), so it is checked again here, for any
 * provider a payment names: a payment taken while another provider was on still reaches its own adapter.
 */
function refuseWrongMode(provider: 'cashfree' | 'razorpay', live: boolean): void {
  if (live === (env.APP_ENV === 'production')) return;
  throw new IntegrationError(provider, 'configure', false, {
    cause: new Error(`${provider} is in ${live ? 'live' : 'test'} mode on APP_ENV=${env.APP_ENV}`),
  });
}

/** The adapter for a payment's own provider: status checks, refunds and reconciliation never use the default. */
export function gatewayFor(provider: PaymentProvider): PaymentGateway {
  switch (provider) {
    case 'fake':
      fake ??= fakeGateway();
      return fake;
    case 'cashfree': {
      if (cashfree) return cashfree;
      const config = cashfreeConfigFromEnv();
      // A payment made while Cashfree was on, read after its keys were removed: nothing here can reach it.
      if (!config)
        throw new IntegrationError('cashfree', 'configure', false, {
          cause: new Error('CASHFREE_APP_ID and CASHFREE_SECRET_KEY are not set'),
        });
      refuseWrongMode('cashfree', config.environment === 'production');
      cashfree = cashfreeGateway(config);
      return cashfree;
    }
    case 'razorpay': {
      if (razorpay) return razorpay;
      const config = razorpayConfigFromEnv();
      if (!config)
        throw new IntegrationError('razorpay', 'configure', false, {
          cause: new Error(
            'RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and RAZORPAY_WEBHOOK_SECRET are not set',
          ),
        });
      refuseWrongMode('razorpay', config.keyId.startsWith('rzp_live_'));
      razorpay = razorpayGateway(config);
      return razorpay;
    }
  }
}

/**
 * The provider PAYMENT_PROVIDER names, for a new checkout; read on every call (a test switches it). With `none`
 * (production until a merchant account is live) it throws 409 PAYMENTS_NOT_ENABLED, and nothing else in the API
 * needs a provider, so production still starts and serves menus.
 */
/**
 * Whether a checkout takes real money: a provider in production. Staging's provider runs in test mode and the fake
 * moves nothing, so neither counts. While it does, only a store with the `real_payments` flag may check out (P5.11:
 * one pilot store first).
 */
export function takesRealMoney(): boolean {
  return (
    env.APP_ENV === 'production' &&
    env.PAYMENT_PROVIDER !== 'none' &&
    env.PAYMENT_PROVIDER !== 'fake'
  );
}

export function paymentGateway(): PaymentGateway {
  if (env.PAYMENT_PROVIDER === 'none') throw paymentsNotEnabled();
  return gatewayFor(env.PAYMENT_PROVIDER);
}
