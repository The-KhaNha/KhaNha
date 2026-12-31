import { Router, type RequestHandler } from 'express';
import * as admin from '../controllers/admin.controller';
import * as announcements from '../controllers/announcement.controller';
import * as complaint from '../controllers/complaint.controller';
import * as reviews from '../controllers/review.controller';
import * as whatsapp from '../controllers/whatsapp.controller';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { writeLimiter } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { env } from '../utils/env';
import { notFound } from '../utils/errors';
import {
  adminStoreListQuerySchema,
  archiveBrandSchema,
  auditQuerySchema,
  createBrandInviteSchema,
  createBrandSchema,
  stagingTeamAssignSchema,
  storeStatusReasonSchema,
  updateFlagSchema,
  updateSettingsSchema,
} from '../schemas/admin.schema';
import {
  createPlatformAnnouncementSchema,
  updatePlatformAnnouncementSchema,
} from '../schemas/announcement.schema';
import { listComplaintsQuerySchema, resolveComplaintSchema } from '../schemas/complaint.schema';
import { listManagedReviewsSchema, moderateReviewSchema } from '../schemas/review.schema';
import { storeIdParamsSchema, storeWhatsAppSchema } from '../schemas/whatsapp.schema';
import {
  listReconExceptionsQuerySchema,
  listRefundsQuerySchema,
  resolveReconExceptionSchema,
} from '../schemas/recon.schema';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireAdmin);

adminRouter.get('/settings', admin.getSettings);
adminRouter.patch('/settings', writeLimiter, validate(updateSettingsSchema), admin.updateSettings);
adminRouter.get('/audit', validate(auditQuerySchema, 'query'), admin.listAudit);
adminRouter.get('/flags', admin.listFlags);
adminRouter.patch('/flags/:key', writeLimiter, validate(updateFlagSchema), admin.updateFlag);
// Complaints that reached the platform (P7-B.7): written to the grievance officer, or escalated from a store.
adminRouter.get(
  '/complaints',
  validate(listComplaintsQuerySchema, 'query'),
  complaint.listEscalatedComplaints,
);
adminRouter.post(
  '/complaints/:complaintId/resolve',
  writeLimiter,
  validate(resolveComplaintSchema),
  complaint.resolveComplaint,
);
// Reviews waiting for the platform (P7.5): flagged by the blocked words or reported by a café; published or hidden here.
adminRouter.get('/reviews', validate(listManagedReviewsSchema, 'query'), reviews.listAdminReviews);
adminRouter.patch(
  '/reviews/:id',
  writeLimiter,
  validate(moderateReviewSchema),
  reviews.moderateReview,
);
// A café's WhatsApp number (P7-B.3a): the one Meta approved, recorded by an admin and set LIVE.
adminRouter.get('/stores/whatsapp', whatsapp.listStoreWhatsApp);
adminRouter.patch(
  '/stores/:storeId/whatsapp',
  writeLimiter,
  validate(storeIdParamsSchema, 'params'),
  validate(storeWhatsAppSchema),
  whatsapp.setStoreWhatsApp,
);
// Stores (P7.4): suspend, restore and archive with a reason, and the read-only support view (D8). The view is a
// route of its own, not a capability: MATRIX gives ADMIN nothing at a store, so its order routes stay closed to them.
adminRouter.get('/stores', validate(adminStoreListQuerySchema, 'query'), admin.listAdminStores);
for (const [move, handler] of [
  ['suspend', admin.suspendStore],
  ['restore', admin.restoreStore],
  ['archive', admin.archiveStore],
] as const)
  adminRouter.post(
    `/stores/:storeId/${move}`,
    writeLimiter,
    validate(storeIdParamsSchema, 'params'),
    validate(storeStatusReasonSchema),
    handler,
  );
adminRouter.get(
  '/stores/:storeId/view',
  validate(storeIdParamsSchema, 'params'),
  admin.getStoreView,
);
// The platform's notices on the store list (P7-B.4): announcements with no store.
adminRouter.get('/announcements', announcements.listAnnouncements);
adminRouter.post(
  '/announcements',
  writeLimiter,
  validate(createPlatformAnnouncementSchema),
  announcements.createAnnouncement,
);
adminRouter.patch(
  '/announcements/:announcementId',
  writeLimiter,
  validate(updatePlatformAnnouncementSchema),
  announcements.updateAnnouncement,
);
adminRouter.delete(
  '/announcements/:announcementId',
  writeLimiter,
  announcements.deleteAnnouncement,
);
// Reconciliation (P5.10): what did not agree about money, and refunds a person must look at. No screen until P7.4.
adminRouter.get(
  '/recon/exceptions',
  validate(listReconExceptionsQuerySchema, 'query'),
  admin.listReconExceptions,
);
adminRouter.post(
  '/recon/exceptions/:exceptionId/resolve',
  writeLimiter,
  validate(resolveReconExceptionSchema),
  admin.resolveReconException,
);
adminRouter.get('/refunds', validate(listRefundsQuerySchema, 'query'), admin.listRefunds);
adminRouter.post('/refunds/:refundId/retry', writeLimiter, admin.retryRefund);
// Restaurant onboarding (P7.4a): brands and their owner invites; accepting one is /api/me (PR 02).
adminRouter.get('/brands', admin.listBrands);
adminRouter.post('/brands', writeLimiter, validate(createBrandSchema), admin.createBrand);
adminRouter.post(
  '/brands/:brandId/invites',
  writeLimiter,
  validate(createBrandInviteSchema),
  admin.createOwnerInvite,
);
adminRouter.delete('/brands/:brandId/invites/:inviteId', writeLimiter, admin.revokeOwnerInvite);
// A chain with no owner, once its branches are archived (an owned chain is its owner's to delete).
adminRouter.post(
  '/brands/:brandId/archive',
  writeLimiter,
  validate(archiveBrandSchema),
  admin.archiveBrand,
);

// Test tooling for staging (and local): put any account on any store's team with no invite, an admin included. In
// production the routes do not exist, so the 404 says nothing about them.
const notInProduction: RequestHandler = (_req, _res, next) =>
  next(env.APP_ENV === 'production' ? notFound() : undefined);
adminRouter.get('/staging/team', notInProduction, admin.listStagingTeam);
adminRouter.put(
  '/staging/team',
  notInProduction,
  writeLimiter,
  validate(stagingTeamAssignSchema),
  admin.assignStagingTeam,
);
