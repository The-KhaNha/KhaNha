import { HIDDEN_STATUSES } from '../orders/orderStatus';
import type { OrderStatus } from '../../types/api';

/** Still about paying: checked out and not paid yet, or let go unpaid (a late payment may still land). */
export function isAwaitingPayment(status: OrderStatus): boolean {
  return HIDDEN_STATUSES.includes(status);
}
