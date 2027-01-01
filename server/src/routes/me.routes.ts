import { Router } from 'express';
import * as auth from '../controllers/auth.controller';
import * as complaint from '../controllers/complaint.controller';
import * as favourite from '../controllers/favourite.controller';
import * as notification from '../controllers/notification.controller';
import * as team from '../controllers/team.controller';
import * as usuals from '../controllers/usuals.controller';
import * as whatsapp from '../controllers/whatsapp.controller';
import { requireAuth } from '../middleware/auth';
import {
  complaintLimiter,
  emailCodeHourlyLimiter,
  emailCodeLimiter,
  inviteAcceptLimiter,
  writeLimiter,
} from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { updateMeSchema, verifyEmailSchema } from '../schemas/auth.schema';
import { officerComplaintSchema } from '../schemas/complaint.schema';
import {
  listNotificationsSchema,
  pushSubscriptionParamsSchema,
  pushSubscriptionSchema,
} from '../schemas/notification.schema';
import { acceptInviteSchema } from '../schemas/team.schema';
import {
  storeIdParamsSchema,
  whatsappLinkCodeSchema,
  whatsappUpdatesSchema,
} from '../schemas/whatsapp.schema';

export const meRouter = Router();

meRouter.patch('/', requireAuth, writeLimiter, validate(updateMeSchema), auth.updateMe);
// P15 part 03: the emailed code, checked by the server with Supabase Auth (never the token's own amr, which a phone
// code would satisfy too). The code travels in the body, which REDACT_PATHS covers.
meRouter.post(
  '/email/verified',
  requireAuth,
  writeLimiter,
  emailCodeLimiter,
  emailCodeHourlyLimiter,
  validate(verifyEmailSchema),
  auth.verifyEmail,
);
// Self-service deletion (ROADMAP P9.4): no body; delete_own_account decides whether the account may go.
meRouter.delete('/', requireAuth, writeLimiter, auth.deleteMe);

// The token travels in the body: the access log keeps the path, and field redaction (REDACT_PATHS) covers the body.
meRouter.post(
  '/invites/accept',
  requireAuth,
  inviteAcceptLimiter,
  validate(acceptInviteSchema),
  team.acceptInvite,
);
// An owner invite (P7.4a). The same limiter instance as store invites, so guesses at either count together.
meRouter.post(
  '/brand-invites/accept',
  requireAuth,
  inviteAcceptLimiter,
  validate(acceptInviteSchema),
  team.acceptOwnerInvite,
);

// Your usuals (P7.6): one person's, so never cached.
meRouter.get(
  '/stores/:storeId/usuals',
  requireAuth,
  validate(storeIdParamsSchema, 'params'),
  usuals.listUsuals,
);

// My restaurants (P12.3): the caller's own list; a malformed id is 404 like an unknown one.
meRouter.get('/favourite-stores', requireAuth, favourite.listFavouriteStores);
meRouter.put('/favourite-stores/:storeId', requireAuth, writeLimiter, favourite.addFavouriteStore);
meRouter.delete(
  '/favourite-stores/:storeId',
  requireAuth,
  writeLimiter,
  favourite.removeFavouriteStore,
);

// Complaints (P7-B.7): the caller's own, and a new one to the grievance officer.
meRouter.get('/complaints', requireAuth, complaint.listOwnComplaints);
meRouter.post(
  '/complaints',
  requireAuth,
  complaintLimiter,
  validate(officerComplaintSchema),
  complaint.writeToOfficer,
);

// WhatsApp (P7-B.3a): a code to link a chat through a café's number, order updates on or off, and unlinking.
meRouter.post(
  '/whatsapp/link-code',
  requireAuth,
  writeLimiter,
  validate(whatsappLinkCodeSchema),
  whatsapp.createLinkCode,
);
meRouter.patch(
  '/whatsapp',
  requireAuth,
  writeLimiter,
  validate(whatsappUpdatesSchema),
  whatsapp.setUpdates,
);
meRouter.delete('/whatsapp', requireAuth, writeLimiter, whatsapp.unlink);

// Notifications (P6.3): the caller's own rows and devices, never cached (app.ts sends no-cache on every /api).
meRouter.get(
  '/notifications',
  requireAuth,
  validate(listNotificationsSchema, 'query'),
  notification.listNotifications,
);
meRouter.post('/notifications/read', requireAuth, writeLimiter, notification.markNotificationsRead);
meRouter.post(
  '/push-subscriptions',
  requireAuth,
  writeLimiter,
  validate(pushSubscriptionSchema),
  notification.savePushSubscription,
);
meRouter.delete(
  '/push-subscriptions/:id',
  requireAuth,
  writeLimiter,
  validate(pushSubscriptionParamsSchema, 'params'),
  notification.deletePushSubscription,
);
