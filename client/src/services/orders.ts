import type {
  CheckoutQuote,
  CollectInput,
  CreateOrderInput,
  Order,
  OrderStatus,
} from '../types/api';
import { request } from './api';

export async function createOrder(input: CreateOrderInput): Promise<Order> {
  const { order } = await request<{ order: Order }>('/orders', { method: 'POST', body: input });
  return order;
}

export async function fetchOrders(status?: OrderStatus): Promise<Order[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  const { orders } = await request<{ orders: Order[] }>(`/orders${query}`);
  return orders;
}

export async function fetchOrder(id: string): Promise<Order> {
  const { order } = await request<{ order: Order }>(`/orders/${encodeURIComponent(id)}`);
  return order;
}

const storeOrders = (storeId: string, tail = '') =>
  `/stores/${encodeURIComponent(storeId)}/orders${tail}`;

/** The order board of one store (`orders.view`). */
export async function fetchStoreOrders(storeId: string): Promise<Order[]> {
  const { orders } = await request<{ orders: Order[] }>(storeOrders(storeId));
  return orders;
}

export async function updateOrderStatus(
  storeId: string,
  id: string,
  status: OrderStatus,
): Promise<Order> {
  const { order } = await request<{ order: Order }>(
    storeOrders(storeId, `/${encodeURIComponent(id)}/status`),
    {
      method: 'PATCH',
      body: { status },
    },
  );
  return order;
}

/** What placing this cart now would cost and promise (P6.1); the same errors as `createOrder`, nothing written. */
export async function quoteCheckout(
  input: Pick<CreateOrderInput, 'items' | 'storeId'>,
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

/** Hands an order over: `QR`/`CODE` with the checked code, or `MANUAL` (name and phone checked). A repeat is a 200. */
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
