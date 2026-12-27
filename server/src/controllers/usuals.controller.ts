import type { RequestHandler } from 'express';
import { currentUser } from '../middleware/auth';
import * as usualsService from '../services/usuals.service';
import { toUsualDto } from '../utils/serializers';

/** GET /api/me/stores/:storeId/usuals: the caller's own most-ordered items there. */
export const listUsuals: RequestHandler<{ storeId: string }> = async (req, res) => {
  const { id, role } = currentUser(req);
  const rows = await usualsService.listUsuals(id, role, req.params.storeId);
  // userId: whose usuals these are, so the browser shows them only while that account is the one signed in.
  res.set('Cache-Control', 'private, no-store').json({ userId: id, items: rows.map(toUsualDto) });
};
