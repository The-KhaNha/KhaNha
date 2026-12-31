import { Router } from 'express';
import * as analytics from '../controllers/analytics.controller';
import * as brand from '../controllers/brand.controller';
import { requireAuth } from '../middleware/auth';
import { emailCodeHourlyLimiter, emailCodeLimiter, writeLimiter } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { analyticsRangeQuerySchema } from '../schemas/analytics.schema';
import { pushTemplateSchema } from '../schemas/menuItem.schema';
import { archiveSchema, createStoreSchema } from '../schemas/store.schema';

export const brandRouter = Router();

// A brand's owner opens branches (P3.1, D6); a platform admin makes brands (/api/admin/brands, P7.4a).
brandRouter.get('/mine', requireAuth, brand.listMyBrands);
brandRouter.post(
  '/:brandId/stores',
  requireAuth,
  writeLimiter,
  validate(createStoreSchema),
  brand.createStore,
);
// The owner pushes template items to branches (P3.1, D2); the service admits only the brand's owner (else 404).
brandRouter.post(
  '/:brandId/template/push',
  requireAuth,
  writeLimiter,
  validate(pushTemplateSchema),
  brand.pushTemplate,
);
// The owner deletes a chain once every branch is deleted: the typed name, then a second step (as a branch's delete).
brandRouter.post(
  '/:brandId/archive',
  requireAuth,
  writeLimiter,
  emailCodeLimiter,
  emailCodeHourlyLimiter,
  validate(archiveSchema),
  brand.archiveBrand,
);

// The owner's branches side by side (P7.1); the service admits only the brand's owner (else 404).
brandRouter.get(
  '/:brandId/analytics/summary',
  requireAuth,
  validate(analyticsRangeQuerySchema, 'query'),
  analytics.getBrandSummary,
);
