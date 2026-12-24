import type { RequestHandler, Response } from 'express';
import { currentStore, currentUser, requestContext } from '../middleware/auth';
import type {
  CancelOwnOrderInput,
  CancelStoreOrderInput,
  ListOrdersQuery,
  PickupInput,
  RejectOrderInput,
  StatedReason,
  VerifyPickupInput,
} from '../schemas/order.schema';
import * as orderService from '../services/order.service';
import * as pickupService from '../services/pickup.service';
import type { OrderStatus } from '../types/enums';
import type { BodyHandler, QueryHandler } from '../types/http';
import { toOrderDetailDto, toOrderDto } from '../utils/serializers';

type OrderParams = { id: string };
type StoreOrderParams = { storeId: string; orderId: string };

export const listOrders: QueryHandler<ListOrdersQuery> = async (req, res) => {
  const orders = await orderService.listOrders(currentUser(req), req.query.status);
  // The caller's own orders: a ready one carries its pickup code where its store checks codes.
  const checked = await pickupService.pickupCodeStores(orders.map((o) => o.store_id));
  res.json({ orders: orders.map((order) => toOrderDto(order, checked.has(order.store_id))) });
};

/** GET /api/stores/:storeId/orders, after requireStore('orders.view'). */
export const listStoreOrders: QueryHandler<ListOrdersQuery> = async (req, res) => {
  const orders = await orderService.listStoreOrders([currentStore(req).id], req.query.status);
  // Staff never see a pickup code, even on an order they placed themselves.
  res.json({ orders: orders.map((order) => ({ ...toOrderDto(order), prep: order.prep })) });
};

export const getOrder: RequestHandler<OrderParams> = async (req, res) => {
  const { order, forOwner, timeline, cancel } = await orderService.getOrderDetail(
    currentUser(req),
    req.params.id,
  );
  const showCode = forOwner && (await pickupService.pickupCodeStores([order.store_id])).size > 0;
  res.json({ order: toOrderDetailDto(order, timeline, forOwner, showCode, cancel) });
};

/**
 * POST /api/orders/:id/cancel: the customer cancels their own order, under the terms it was placed with, refused when
 * it would now refund less than they were shown.
 */
export const cancelOrder: BodyHandler<CancelOwnOrderInput, OrderParams> = async (req, res) => {
  const { order: updated, repeated } = await orderService.cancelOwnOrder(
    currentUser(req),
    req.params.id,
    requestContext(req),
    req.body?.refundPercent,
  );
  const order = toOrderDto(updated);
  req.log.info(
    { orderId: order.id, orderNumber: order.orderNumber, storeId: order.store.id },
    repeated ? 'Order cancellation repeated' : 'Order cancelled by its customer',
  );
  res.json({ order });
};

/** GET /api/stores/:storeId/orders/:orderId, after requireStore('orders.view'): the detail sheet (P6.4). */
export const getStoreOrder: RequestHandler<StoreOrderParams> = async (req, res) => {
  const { order, timeline } = await orderService.getStoreOrder(
    currentStore(req).id,
    req.params.orderId,
  );
  res.json({ order: toOrderDetailDto(order, timeline, false) });
};

// The board's commands (P6.4), after requireStore('orders.transition'): one move each, a repeat 200 with no event.
export const startStoreOrder: RequestHandler<StoreOrderParams> = (req, res) =>
  moveOrder(req, res, req.params.orderId, 'PREPARING');
export const readyStoreOrder: RequestHandler<StoreOrderParams> = (req, res) =>
  moveOrder(req, res, req.params.orderId, 'READY');
// A reason and a note are optional (a client deployed before P5.8 sends no body); always a full refund.
export const cancelStoreOrder: BodyHandler<CancelStoreOrderInput, StoreOrderParams> = (req, res) =>
  moveOrder(req, res, req.params.orderId, 'CANCELLED', undefined, req.body);
// Acceptance (P5.5): a paid order waiting in AWAITING_ACCEPTANCE; a rejection refunds it in full.
export const acceptStoreOrder: RequestHandler<StoreOrderParams> = (req, res) =>
  moveOrder(req, res, req.params.orderId, 'PLACED');
export const rejectStoreOrder: BodyHandler<RejectOrderInput, StoreOrderParams> = (req, res) =>
  moveOrder(req, res, req.params.orderId, 'REJECTED', undefined, req.body);

/**
 * POST /api/stores/:storeId/orders/:orderId/reveal-phone, after requireStore('orders.viewCustomerPhone'): the number,
 * audited. The log names who asked, never the number.
 */
export const revealCustomerPhone: RequestHandler<StoreOrderParams> = async (req, res) => {
  const storeId = currentStore(req).id;
  const ctx = requestContext(req);
  const phone = await orderService.revealCustomerPhone(storeId, req.params.orderId, ctx);
  req.log.info(
    { orderId: req.params.orderId, storeId, by: ctx.actor.id, revealed: phone !== null },
    'Customer phone revealed',
  );
  res.json({ phone });
};

/**
 * POST /api/stores/:storeId/orders/verify-pickup, after requireStore('orders.transition'): the orders the code opens.
 * The code is never logged.
 */
export const verifyPickup: BodyHandler<VerifyPickupInput, { storeId: string }> = async (
  req,
  res,
) => {
  const storeId = currentStore(req).id;
  const orders = await pickupService.verifyPickup(storeId, req.body.code, requestContext(req));
  req.log.info({ storeId, matches: orders.length }, 'Pickup code matched');
  res.json({ orders: orders.map((order) => toOrderDto(order)) });
};

/** POST /api/stores/:storeId/orders/:orderId/collect, after requireStore('orders.transition'). */
export const collectStoreOrder: BodyHandler<PickupInput, StoreOrderParams> = (req, res) =>
  moveOrder(req, res, req.params.orderId, 'COLLECTED', req.body);

async function moveOrder(
  req: Parameters<RequestHandler>[0],
  res: Response,
  orderId: string,
  nextStatus: OrderStatus,
  pickup?: PickupInput,
  stated?: StatedReason,
): Promise<void> {
  const ctx = requestContext(req);
  const storeId = currentStore(req).id;
  const { order: updated, repeated } = await orderService.updateOrderStatus(
    currentUser(req),
    orderId,
    nextStatus,
    ctx,
    storeId,
    pickup,
    stated,
  );
  const order = toOrderDto(updated);
  req.log.info(
    {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      storeId: order.store.id,
      by: ctx.actor.id,
      ...(pickup && { pickupMethod: pickup.method }),
      ...(stated?.reason && { reason: stated.reason }),
    },
    // A repeat answers the same 200 (a retried request, a second device), but changed nothing: told apart in the logs,
    // like a replayed placement.
    repeated ? 'Order status repeated' : 'Order status changed',
  );
  res.json({ order });
}
