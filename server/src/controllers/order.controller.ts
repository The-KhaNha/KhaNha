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
import { toOrderDto } from '../utils/serializers';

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
  const user = currentUser(req);
  const order = await orderService.getOrder(user, req.params.id);
  res.json({ order: toOrderDto(order, order.user_id === user.id) });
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
  const order = toOrderDto(updated);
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
