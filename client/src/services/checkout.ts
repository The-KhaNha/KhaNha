import type { Checkout, CheckoutInput, Order, OrderDetail } from '../types/api';
import { request } from './api';

const orderPath = (orderId: string, tail: string) =>
  `/orders/${encodeURIComponent(orderId)}${tail}`;

/**
 * Starts a checkout (P5.3): the order waits for payment with its stock held, and `payment.session` says where the
 * customer pays. The same `idempotencyKey` answers with the same checkout (a lost answer never starts a second one).
 */
export async function createCheckout(input: CheckoutInput): Promise<Checkout> {
  return request<Checkout>('/checkout', { method: 'POST', body: input });
}

/** What a payment confirm answers: the order, with the cancel offer its detail would carry (missing when it could not
 * be read: the page keeps what it had and reads the order again). */
export type ConfirmedOrder = Order & Partial<Pick<OrderDetail, 'cancel'>>;

/**
 * Back from the payment page: the server asks the provider and answers the order, placed once paid. 409
 * PAYMENT_NOT_COMPLETED while the provider has no payment yet, 409 CHECKOUT_EXPIRED once the hold is gone unpaid. It
 * carries the order detail's `cancel` offer, so the page can show it before reading the order again.
 */
export async function confirmPayment(orderId: string): Promise<ConfirmedOrder> {
  const { order } = await request<{ order: ConfirmedOrder }>(
    orderPath(orderId, '/payment/confirm'),
    {
      method: 'POST',
    },
  );
  return order;
}

/** Try again: a payment page for the same checkout while its hold lasts (`payment` null once it is paid). */
export async function newPaymentSession(orderId: string): Promise<Checkout> {
  return request<Checkout>(orderPath(orderId, '/payment/session'), { method: 'POST' });
}

/** Lets an unpaid checkout go: its stock goes back. A repeat answers the order as it is. */
export async function abandonCheckout(orderId: string): Promise<Order> {
  const { order } = await request<{ order: Order }>(orderPath(orderId, '/abandon'), {
    method: 'POST',
  });
  return order;
}
