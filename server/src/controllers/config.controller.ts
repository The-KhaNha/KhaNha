import type { RequestHandler } from 'express';
import { currentStore, currentUser } from '../middleware/auth';
import * as configService from '../services/config.service';

export const getConfig: RequestHandler = async (_req, res) => {
  res.json(await configService.getConfig());
};

/**
 * GET /api/stores/:storeId/features, after requireStore('orders.view'): the client-visible flags for this store and
 * caller (P6.4), so a flag turned on for some stores (`pickup_qr`, `notifications_push`) reaches their boards.
 */
export const getStoreFeatures: RequestHandler = async (req, res) => {
  const { id: userId, role } = currentUser(req);
  res.json({
    features: await configService.clientFeatures({ storeId: currentStore(req).id, userId, role }),
  });
};
