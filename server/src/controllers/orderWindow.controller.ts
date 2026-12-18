import type { RequestHandler } from 'express';
import { currentStore, requestContext } from '../middleware/auth';
import type {
  ChangeOrderWindowRunInput,
  SaveOrderWindowInput,
} from '../schemas/orderWindow.schema';
import * as orderWindowService from '../services/orderWindow.service';
import type { BodyHandler } from '../types/http';

// Every handler runs after requireStore('preorders.manage'), so the store is the caller's to manage (P7-B.5).

/** GET /api/stores/:storeId/order-windows: the store's live pre-orders with their next runs. */
export const listOrderWindows: RequestHandler = async (req, res) => {
  res.json({ orderWindows: await orderWindowService.listOrderWindows(currentStore(req).id) });
};

/** GET /api/stores/:storeId/order-windows/:windowId */
export const getOrderWindow: RequestHandler = async (req, res) => {
  res.json({
    orderWindow: await orderWindowService.getOrderWindow(
      currentStore(req).id,
      String(req.params.windowId),
    ),
  });
};

/** POST /api/stores/:storeId/order-windows: 201 with the pre-order and its first runs. */
export const createOrderWindow: BodyHandler<SaveOrderWindowInput> = async (req, res) => {
  const orderWindow = await orderWindowService.saveOrderWindow(
    currentStore(req).id,
    null,
    req.body,
    requestContext(req),
  );
  req.log.info({ orderWindowId: orderWindow.id }, 'Pre-order created');
  res.status(201).json({ orderWindow });
};

/** PATCH /api/stores/:storeId/order-windows/:windowId: the whole pre-order, as the form holds it. */
export const updateOrderWindow: BodyHandler<SaveOrderWindowInput> = async (req, res) => {
  res.json({
    orderWindow: await orderWindowService.saveOrderWindow(
      currentStore(req).id,
      String(req.params.windowId),
      req.body,
      requestContext(req),
    ),
  });
};

/** DELETE /api/stores/:storeId/order-windows/:windowId: 204, a repeat too. */
export const deleteOrderWindow: RequestHandler = async (req, res) => {
  await orderWindowService.deleteOrderWindow(
    currentStore(req).id,
    String(req.params.windowId),
    requestContext(req),
  );
  res.status(204).end();
};

/** PATCH /api/stores/:storeId/order-windows/:windowId/runs/:runId: skip one run, or move it. */
export const changeOrderWindowRun: BodyHandler<ChangeOrderWindowRunInput> = async (req, res) => {
  res.json({
    orderWindow: await orderWindowService.changeOrderWindowRun(
      currentStore(req).id,
      String(req.params.windowId),
      String(req.params.runId),
      req.body,
      requestContext(req),
    ),
  });
};
