import type { RequestHandler } from 'express';
import { currentUser, requestContext } from '../middleware/auth';
import type { PushTemplateInput } from '../schemas/menuItem.schema';
import type { ArchiveInput, CreateStoreInput } from '../schemas/store.schema';
import * as brandService from '../services/brand.service';
import type { BodyHandler } from '../types/http';

/** GET /api/brands/mine: the brands the caller owns; [] for anyone else. */
export const listMyBrands: RequestHandler = async (req, res) => {
  res.json({ brands: await brandService.listMyBrands(currentUser(req)) });
};

/** POST /api/brands/:brandId/stores: a new DRAFT branch, copied from the brand's template. */
export const createStore: BodyHandler<CreateStoreInput> = async (req, res) => {
  const store = await brandService.createStore(
    String(req.params.brandId),
    req.body,
    currentUser(req),
    requestContext(req),
  );
  res.status(201).json({ store });
};

/** POST /api/brands/:brandId/template/push: answers how many branch copies were changed or created. */
export const pushTemplate: BodyHandler<PushTemplateInput> = async (req, res) => {
  const updated = await brandService.pushTemplate(
    String(req.params.brandId),
    req.body,
    currentUser(req),
    requestContext(req),
  );
  res.json({ updated });
};

/** POST /api/brands/:brandId/archive: the owner deletes a chain whose branches are all deleted. Logs only a change. */
export const archiveBrand: BodyHandler<ArchiveInput> = async (req, res) => {
  const user = currentUser(req);
  const brand = await brandService.archiveBrand(
    String(req.params.brandId),
    req.body,
    user,
    requestContext(req),
  );
  req.log.info({ brandId: brand.id, by: user.id }, 'Chain archived');
  res.json({ brand });
};
