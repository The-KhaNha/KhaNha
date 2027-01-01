import type { RequestHandler } from 'express';
import { currentUser } from '../middleware/auth';
import * as favouriteService from '../services/favourite.service';

/** GET /api/me/favourite-stores: the caller's own list, never stored by a browser or proxy. */
export const listFavouriteStores: RequestHandler = async (req, res) => {
  const list = await favouriteService.listFavouriteStores(currentUser(req).id);
  res.set('Cache-Control', 'private, no-store').json(list);
};

/** PUT /api/me/favourite-stores/:storeId: 204, also when it was already kept. */
export const addFavouriteStore: RequestHandler<{ storeId: string }> = async (req, res) => {
  await favouriteService.addFavouriteStore(currentUser(req).id, req.params.storeId);
  res.status(204).end();
};

/** DELETE /api/me/favourite-stores/:storeId: 204, also when it was not kept. */
export const removeFavouriteStore: RequestHandler<{ storeId: string }> = async (req, res) => {
  await favouriteService.removeFavouriteStore(currentUser(req).id, req.params.storeId);
  res.status(204).end();
};
