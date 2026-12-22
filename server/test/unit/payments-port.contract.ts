import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PaymentGateway } from '../../src/integrations/payments/port';

/** A payment's outcome as the contract's webhook test describes it; each driver writes its provider's own body. */
export interface PaymentWebhook {
  gatewayOrderId: string;
  status: 'PAID' | 'FAILED';
}
import { IntegrationError } from '../../src/utils/errors';

/** What a test does that only a person could do at the provider's page. */
export interface GatewayDriver {
  pay(gatewayOrderId: string): Promise<void>;
  /** The provider's webhook for this outcome, signed as it would send it, with its headers. */
  signedWebhook(event: PaymentWebhook): { rawBody: Buffer; headers: Record<string, string> };
  /** false for an adapter whose settlement report is not built: its own test pins the refusal instead. */
  settlements?: false;
}

const newOrder = (amountPaise = 25_000) => ({
  orderId: randomUUID(),
  amountPaise,
  // Checkout always has one (requiredPhoneField), and a provider may require it (Cashfree does).
  customer: { id: randomUUID(), phone: '9876543210' },
  returnUrl: 'http://localhost:5173/orders/return',
  notifyUrl: 'http://localhost:8000/api/webhooks/payments',
  expiresAt: new Date(Date.now() + 10 * 60 * 1000),
});

/**
 * The suite every PaymentGateway adapter must pass (P5.1): run against the fake here, and against each provider's
 * sandbox by its adapter's PR. Not a test file itself (no `.test.ts`), so it runs only where it is called.
 */
export function gatewayContract(make: () => PaymentGateway, driver: GatewayDriver): void {
  describe(`PaymentGateway contract: ${make().provider}`, () => {
    // The checkout passes the provider order it attached (a replay): every provider answers that one again, whether or
    // not its create is idempotent on our order id (Razorpay's is not).
    it('answers a retried create with the provider order the checkout attached', async () => {
      const gateway = make();
      const input = newOrder();
      const first = await gateway.createOrder(input);
      const again = await gateway.createOrder({ ...input, gatewayOrderId: first.gatewayOrderId });
      expect(again.gatewayOrderId).toBe(first.gatewayOrderId);
      expect(['redirect', 'sdk']).toContain(first.session.mode);
      await expect(gateway.getOrderStatus(first.gatewayOrderId)).resolves.toEqual({
        gatewayOrderId: first.gatewayOrderId,
        status: 'PENDING',
        amountPaise: input.amountPaise,
        method: expect.any(String),
      });
    });

    it('refuses a retried create whose amount changed', async () => {
      const gateway = make();
      const input = newOrder(10_000);
      const { gatewayOrderId } = await gateway.createOrder(input);
      await expect(
        gateway.createOrder({ ...input, amountPaise: 15_000, gatewayOrderId }),
      ).rejects.toBeInstanceOf(IntegrationError);
    });

    it('fails a status read of an unknown id as an IntegrationError', async () => {
      await expect(make().getOrderStatus(randomUUID())).rejects.toBeInstanceOf(IntegrationError);
    });

    it('refunds idempotently on our refund id, and never more than was paid', async () => {
      const gateway = make();
      const { gatewayOrderId } = await gateway.createOrder(newOrder(10_000));
      await driver.pay(gatewayOrderId);
      const refund = { gatewayOrderId, refundId: randomUUID(), amountPaise: 6_000, note: 'test' };
      const first = await gateway.refund(refund);
      const again = await gateway.refund(refund);
      expect(again).toEqual(first);
      expect(first).toMatchObject({ refundId: refund.refundId, amountPaise: 6_000 });
      await expect(gateway.getRefund(gatewayOrderId, refund.refundId)).resolves.toEqual(first);
      // A refund it never made is null, not an error: the refund job creates it only then.
      await expect(gateway.getRefund(gatewayOrderId, randomUUID())).resolves.toBeNull();
      // 6,000 of 10,000 is refunded: another 6,000 would be more than was paid.
      await expect(gateway.refund({ ...refund, refundId: randomUUID() })).rejects.toBeInstanceOf(
        IntegrationError,
      );
    });

    it.skipIf(driver.settlements === false)(
      'lists a paid order and its refund in the settlement report of their day, and not of another',
      async () => {
        const gateway = make();
        const { gatewayOrderId } = await gateway.createOrder(newOrder(10_000));
        await driver.pay(gatewayOrderId);
        const refundId = randomUUID();
        await gateway.refund({ gatewayOrderId, refundId, amountPaise: 4_000, note: 'test' });
        const hour = 60 * 60 * 1000;
        const now = Date.now();
        const mine = (items: Awaited<ReturnType<PaymentGateway['listSettlements']>>) =>
          items.filter((item) => item.gatewayOrderId === gatewayOrderId);
        const today = mine(
          await gateway.listSettlements({ from: new Date(now - hour), to: new Date(now + hour) }),
        );
        expect(today).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              kind: 'PAYMENT',
              amountPaise: 10_000,
              feePaise: expect.any(Number),
            }),
            expect.objectContaining({ kind: 'REFUND', refundId, amountPaise: 4_000 }),
          ]),
        );
        expect(today).toHaveLength(2);
        const yesterday = await gateway.listSettlements({
          from: new Date(now - 25 * hour),
          to: new Date(now - 24 * hour),
        });
        expect(mine(yesterday)).toEqual([]);
      },
    );

    it('refuses to refund an order that was not paid', async () => {
      const gateway = make();
      const { gatewayOrderId } = await gateway.createOrder(newOrder());
      await expect(
        gateway.refund({ gatewayOrderId, refundId: randomUUID(), amountPaise: 100, note: 'test' }),
      ).rejects.toBeInstanceOf(IntegrationError);
    });

    it('verifies a signed webhook to the same event every time, and a tampered one to null', async () => {
      const gateway = make();
      const { gatewayOrderId } = await gateway.createOrder(newOrder());
      const { rawBody, headers } = driver.signedWebhook({ gatewayOrderId, status: 'PAID' });
      const event = gateway.verifyWebhook(rawBody, headers);
      expect(event).toEqual({
        kind: 'payment',
        eventId: expect.any(String),
        gatewayOrderId,
        status: 'PAID',
      });
      // The inbox keeps a redelivery once by this id.
      expect(gateway.verifyWebhook(rawBody, headers)).toEqual(event);
      const failed = driver.signedWebhook({ gatewayOrderId, status: 'FAILED' });
      expect(gateway.verifyWebhook(failed.rawBody, failed.headers)).toMatchObject({
        status: 'FAILED',
      });
      // One byte more and the signature no longer matches, whatever the provider's body looks like.
      const tampered = Buffer.concat([rawBody, Buffer.from(' ')]);
      expect(gateway.verifyWebhook(tampered, headers)).toBeNull();
      expect(gateway.verifyWebhook(rawBody, {})).toBeNull();
    });
  });
}
