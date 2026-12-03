import type { RequestHandler, Response } from 'express';
import { currentStore, currentUser, requestContext } from '../middleware/auth';
import type {
  CreateOrderInput,
  ListOrdersQuery,
  PickupInput,
  UpdateOrderStatusInput,
  VerifyPickupInput,
} from '../schemas/order.schema';
import * as orderService from '../services/order.service';
import * as pickupService from '../services/pickup.service';
import type { OrderStatus } from '../types/enums';
import type { BodyHandler, QueryHandler } from '../types/http';
import { toOrderDetailDto, toOrderDto } from '../utils/serializers';

type OrderParams = { id: string };
type StoreOrderParams = { storeId: string; orderId: string };

export const createOrder: BodyHandler<CreateOrderInput> = async (req, res) => {
  const placed = await orderService.createOrder(currentUser(req), req.body, requestContext(req));
  const order = toOrderDto(placed.order);
  req.log.info(
    {
      orderId: order.id,
      orderNumber: order.orderNumber,
      lines: order.items.length,
      total: order.total,
    },
    // A replay is the same order answered again (a retried request): the same shape, so the client's one path
    // handles both, but a distinct message so a burst of them shows up in the logs.
    placed.replayed ? 'Order placement replayed' : 'Order placed',
  );
  res.status(201).json({ order });
};

export const listOrders: QueryHandler<ListOrdersQuery> = async (req, res) => {
  const orders = await orderService.listOrders(currentUser(req), req.query.status);
  // The caller's own orders: a ready one carries its pickup code.
  res.json({ orders: orders.map((order) => toOrderDto(order, true)) });
};

/** GET /api/stores/:storeId/orders, after requireStore('orders.view'). */
export const listStoreOrders: QueryHandler<ListOrdersQuery> = async (req, res) => {
  const orders = await orderService.listStoreOrders([currentStore(req).id], req.query.status);
  // Staff never see a pickup code, even on an order they placed themselves.
  res.json({ orders: orders.map((order) => toOrderDto(order)) });
};

export const getOrder: RequestHandler<OrderParams> = async (req, res) => {
  const { order, forOwner, timeline } = await orderService.getOrderDetail(
    currentUser(req),
    req.params.id,
  );
  res.json({ order: toOrderDetailDto(order, timeline, forOwner) });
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
  moveOrder(req, res, req.params.orderId, 'PREPARING', currentStore(req).id, undefined, true);
export const readyStoreOrder: RequestHandler<StoreOrderParams> = (req, res) =>
  moveOrder(req, res, req.params.orderId, 'READY', currentStore(req).id, undefined, true);
export const cancelStoreOrder: RequestHandler<StoreOrderParams> = (req, res) =>
  moveOrder(req, res, req.params.orderId, 'CANCELLED', currentStore(req).id, undefined, true);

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

/** PATCH /api/stores/:storeId/orders/:orderId/status, after requireStore('orders.transition'). */
export const updateStoreOrderStatus: BodyHandler<UpdateOrderStatusInput, StoreOrderParams> = (
  req,
  res,
) => moveOrder(req, res, req.params.orderId, req.body.status, currentStore(req).id);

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
  moveOrder(req, res, req.params.orderId, 'COLLECTED', currentStore(req).id, req.body);

async function moveOrder(
  req: Parameters<RequestHandler>[0],
  res: Response,
  orderId: string,
  nextStatus: OrderStatus,
  storeId?: string,
  pickup?: PickupInput,
  /** The board's commands answer without the number: it is read only through reveal-phone (P6.4). */
  withoutPhone = false,
): Promise<void> {
  const ctx = requestContext(req);
  const { order: updated, repeated } = await orderService.updateOrderStatus(
    currentUser(req),
    orderId,
    nextStatus,
    ctx,
    storeId,
    pickup,
  );
  const dto = toOrderDto(updated);
  const order = withoutPhone ? { ...dto, customerPhone: null } : dto;
  req.log.info(
    {
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      storeId: order.store.id,
      by: ctx.actor.id,
      ...(pickup && { pickupMethod: pickup.method }),
    },
    // A repeat answers the same 200 (a retried request, a second device), but changed nothing: told apart in the logs,
    // like a replayed placement.
    repeated ? 'Order status repeated' : 'Order status changed',
  );
  res.json({ order });
}
