import type {
  CheckoutQuote,
  CollectInput,
  CheckoutInput,
  Order,
  OrderDetail,
  OrderStatus,
  RejectReason,
  RevealPhone,
} from '../types/api';
import { request } from './api';

export async function fetchOrders(status?: OrderStatus): Promise<Order[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  const { orders } = await request<{ orders: Order[] }>(`/orders${query}`);
  return orders;
}

export async function fetchOrder(id: string): Promise<OrderDetail> {
  const { order } = await request<{ order: OrderDetail }>(`/orders/${encodeURIComponent(id)}`);
  return order;
}

/**
 * The customer cancels their own order, confirming the refund percentage they were shown; a repeat is a 200, too late
 * (or started) a 409 `NOT_CANCELLABLE`, a refund now smaller than shown a 409 `CANCEL_TERMS_CHANGED`.
 */
export async function cancelOrder(id: string, refundPercent?: number): Promise<Order> {
  const { order } = await request<{ order: Order }>(`/orders/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    ...(refundPercent !== undefined && { body: { refundPercent } }),
  });
  return order;
}

const storeOrders = (storeId: string, tail = '') =>
  `/stores/${encodeURIComponent(storeId)}/orders${tail}`;

/** The order board of one store (`orders.view`). */
export async function fetchStoreOrders(storeId: string): Promise<Order[]> {
  const { orders } = await request<{ orders: Order[] }>(storeOrders(storeId));
  return orders;
}

/** What checking this cart out now would cost and promise (P6.1); the same errors as a checkout, nothing written. */
export async function quoteCheckout(
  input: Pick<CheckoutInput, 'items' | 'storeId' | 'windowRunId'>,
  signal?: AbortSignal,
): Promise<CheckoutQuote> {
  const { quote } = await request<{ quote: CheckoutQuote }>('/checkout/quote', {
    method: 'POST',
    body: input,
    signal,
  });
  return quote;
}

/** The orders a typed code or a scanned QR opens (usually one; staff choose by token when several share the code). */
export async function verifyPickup(storeId: string, code: string): Promise<Order[]> {
  const { orders } = await request<{ orders: Order[] }>(storeOrders(storeId, '/verify-pickup'), {
    method: 'POST',
    body: { code },
  });
  return orders;
}

/** Hands an order over: `QR`/`CODE` with the checked code, or `MANUAL` (name and token checked). A repeat is a 200. */
export async function collectOrder(
  storeId: string,
  orderId: string,
  body: CollectInput,
): Promise<Order> {
  const { order } = await request<{ order: Order }>(
    storeOrders(storeId, `/${encodeURIComponent(orderId)}/collect`),
    { method: 'POST', body },
  );
  return order;
}

/** One order of a store with its timeline (`orders.view`); the board opens it from a ticket. */
export async function fetchStoreOrder(storeId: string, orderId: string): Promise<OrderDetail> {
  const { order } = await request<{ order: OrderDetail }>(
    storeOrders(storeId, `/${encodeURIComponent(orderId)}`),
  );
  return order;
}

export type OrderCommand = 'accept' | 'start' | 'ready' | 'cancel';

/** Moves an order one step (`accept`, `start`, `ready`, `cancel`); a repeat is a 200, an impossible move a 409. */
export async function commandOrder(
  storeId: string,
  orderId: string,
  command: OrderCommand,
  /** Only `cancel` reads one: why the store cancelled (always refunded in full). */
  body?: { reason: RejectReason; note?: string },
): Promise<Order> {
  const { order } = await request<{ order: Order }>(
    storeOrders(storeId, `/${encodeURIComponent(orderId)}/${command}`),
    { method: 'POST', body },
  );
  return order;
}

/** Turns an order down (`orders.transition`): the customer is refunded in full and the stock returns. A repeat is a 200. */
export async function rejectOrder(
  storeId: string,
  orderId: string,
  body: { reason: RejectReason; note?: string },
): Promise<Order> {
  const { order } = await request<{ order: Order }>(
    storeOrders(storeId, `/${encodeURIComponent(orderId)}/reject`),
    { method: 'POST', body },
  );
  return order;
}

/** The customer's number, for Call. Every call is audited server-side: ask once per opening, never on render. */
export async function revealCustomerPhone(
  storeId: string,
  orderId: string,
): Promise<string | null> {
  const { phone } = await request<RevealPhone>(
    storeOrders(storeId, `/${encodeURIComponent(orderId)}/reveal-phone`),
    { method: 'POST' },
  );
  return phone;
}
