import express, { Router } from 'express';
import * as admin from '../controllers/admin.controller';
import * as analytics from '../controllers/analytics.controller';
import * as announcements from '../controllers/announcement.controller';
import * as complaint from '../controllers/complaint.controller';
import * as cost from '../controllers/cost.controller';
import * as orderWindow from '../controllers/orderWindow.controller';
import { getStoreFeatures } from '../controllers/config.controller';
import * as media from '../controllers/media.controller';
import * as menu from '../controllers/menu.controller';
import * as modifiers from '../controllers/modifier.controller';
import * as orders from '../controllers/order.controller';
import * as reviews from '../controllers/review.controller';
import * as store from '../controllers/store.controller';
import * as stock from '../controllers/stock.controller';
import * as team from '../controllers/team.controller';
import * as chat from '../controllers/whatsappChat.controller';
import { requireAuth, requireStore } from '../middleware/auth';
import {
  emailCodeHourlyLimiter,
  emailCodeLimiter,
  pickupVerifyLimiter,
  uploadLimiter,
  writeLimiter,
} from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { auditQuerySchema } from '../schemas/admin.schema';
import {
  analyticsItemsQuerySchema,
  analyticsRangeQuerySchema,
  analyticsSummaryQuerySchema,
} from '../schemas/analytics.schema';
import { createAnnouncementSchema, updateAnnouncementSchema } from '../schemas/announcement.schema';
import { decideComplaintSchema, listComplaintsQuerySchema } from '../schemas/complaint.schema';
import { MEDIA_UPLOAD } from '../schemas/limits';
import { createUploadSchema } from '../schemas/media.schema';
import {
  chatListQuerySchema,
  chatReleaseSchema,
  chatReplySchema,
  chatThreadQuerySchema,
} from '../schemas/whatsapp.schema';
import { saveModifierGroupSchema, setItemModifierGroupsSchema } from '../schemas/modifier.schema';
import {
  bulkAvailabilitySchema,
  createMenuItemSchema,
  importMenuItemsSchema,
  reorderMenuSchema,
  updateMenuItemSchema,
} from '../schemas/menuItem.schema';
import {
  cancelStoreOrderSchema,
  collectOrderSchema,
  listOrdersQuerySchema,
  rejectOrderSchema,
  verifyPickupSchema,
} from '../schemas/order.schema';
import { updateStoreSettingsSchema } from '../schemas/storeSettings.schema';
import { setCancellationPolicySchema } from '../schemas/cancellationPolicy.schema';
import {
  archiveSchema,
  storeListQuerySchema,
  storeRefParamsSchema,
  updateStoreProfileSchema,
} from '../schemas/store.schema';
import { createExceptionSchema, setStoreHoursSchema } from '../schemas/storeHours.schema';
import {
  changeOrderWindowRunSchema,
  saveOrderWindowSchema,
  transitionRunSchema,
} from '../schemas/orderWindow.schema';
import { addExpenseSchema, expensesQuerySchema, setCostSchema } from '../schemas/cost.schema';
import { adjustStockSchema, stockMovementsQuerySchema } from '../schemas/stock.schema';
import { createInviteSchema } from '../schemas/team.schema';
import {
  listManagedReviewsSchema,
  listPublicReviewsSchema,
  reportReviewSchema,
} from '../schemas/review.schema';
import { pauseStoreSchema } from '../schemas/storePause.schema';

/** The local-mode upload route (its path is matched in app.ts to lift the JSON body limit). */
export const MEDIA_FILE_ROUTE = '/:storeId/media/uploads/:uploadId/file';
/** A chat photo's local-mode upload route (P16 PR 07), matched in app.ts the same way. */
export const CHAT_PHOTO_FILE_ROUTE = '/:storeId/chats/:chatId/photo-uploads/:uploadId/file';

export const storesRouter = Router();

storesRouter.get('/', validate(storeListQuerySchema, 'query'), store.listStores);
storesRouter.get('/:storeRef', validate(storeRefParamsSchema, 'params'), store.getStoreByRef);
storesRouter.get('/:storeRef/hours', validate(storeRefParamsSchema, 'params'), store.getStoreHours);
storesRouter.get('/:storeRef/menu', validate(storeRefParamsSchema, 'params'), store.getStoreMenu);
// Published reviews (P7.5), newest first; the first page is cached.
storesRouter.get(
  '/:storeRef/reviews',
  validate(storeRefParamsSchema, 'params'),
  validate(listPublicReviewsSchema, 'query'),
  reviews.listPublicReviews,
);
// The counter screen (P6.2): public, tokens only.
storesRouter.get(
  '/:storeRef/display',
  validate(storeRefParamsSchema, 'params'),
  store.getStoreDisplay,
);

// Store-scoped staff routes (P2.3): requireStore admits the caller by capability (domain/permissions.ts).
storesRouter.get(
  '/:storeId/orders',
  requireAuth,
  requireStore('orders.view'),
  validate(listOrdersQuerySchema, 'query'),
  orders.listStoreOrders,
);
// One order for the detail sheet, and the board's commands (P6.4); they replaced PATCH …/status (P6 PR 5).
storesRouter.get(
  '/:storeId/orders/:orderId',
  requireAuth,
  requireStore('orders.view'),
  orders.getStoreOrder,
);
storesRouter.post(
  '/:storeId/orders/:orderId/start',
  requireAuth,
  requireStore('orders.transition'),
  writeLimiter,
  orders.startStoreOrder,
);
storesRouter.post(
  '/:storeId/orders/:orderId/ready',
  requireAuth,
  requireStore('orders.transition'),
  writeLimiter,
  orders.readyStoreOrder,
);
storesRouter.post(
  '/:storeId/orders/:orderId/cancel',
  requireAuth,
  requireStore('orders.transition'),
  writeLimiter,
  validate(cancelStoreOrderSchema),
  orders.cancelStoreOrder,
);
storesRouter.post(
  '/:storeId/orders/:orderId/accept',
  requireAuth,
  requireStore('orders.transition'),
  writeLimiter,
  orders.acceptStoreOrder,
);
storesRouter.post(
  '/:storeId/orders/:orderId/reject',
  requireAuth,
  requireStore('orders.transition'),
  writeLimiter,
  validate(rejectOrderSchema),
  orders.rejectStoreOrder,
);
// The customer's number, one order at a time, audited.
storesRouter.post(
  '/:storeId/orders/:orderId/reveal-phone',
  requireAuth,
  requireStore('orders.viewCustomerPhone'),
  writeLimiter,
  orders.revealCustomerPhone,
);
// The client-visible flags for this store (P6.4): the board reads pickup_qr and notifications_push here.
storesRouter.get('/:storeId/features', requireAuth, requireStore('orders.view'), getStoreFeatures);
// Pickup (P6.2): check what the customer shows, then hand over. Each check is a guess at six digits, so it has its own
// limit; a wrong code at collection also counts against the order (collect_order).
storesRouter.post(
  '/:storeId/orders/verify-pickup',
  requireAuth,
  requireStore('orders.transition'),
  pickupVerifyLimiter,
  validate(verifyPickupSchema),
  orders.verifyPickup,
);
storesRouter.post(
  '/:storeId/orders/:orderId/collect',
  requireAuth,
  requireStore('orders.transition'),
  pickupVerifyLimiter,
  validate(collectOrderSchema),
  orders.collectStoreOrder,
);
storesRouter.get(
  '/:storeId/settings',
  requireAuth,
  requireStore('settings.edit'),
  store.getStoreSettings,
);
storesRouter.patch(
  '/:storeId/settings',
  requireAuth,
  requireStore('settings.edit'),
  writeLimiter,
  validate(updateStoreSettingsSchema),
  store.updateStoreSettings,
);
// The cancellation policy (P5.8): a template or custom rules, saved as the store's next version.
storesRouter.put(
  '/:storeId/cancellation-policy',
  requireAuth,
  requireStore('policy.edit'),
  writeLimiter,
  validate(setCancellationPolicySchema),
  store.setCancellationPolicy,
);
// Complaints about the store's collected orders (P7-B.7).
storesRouter.get(
  '/:storeId/complaints',
  requireAuth,
  requireStore('complaints.decide'),
  validate(listComplaintsQuerySchema, 'query'),
  complaint.listStoreComplaints,
);
storesRouter.post(
  '/:storeId/complaints/:complaintId/decide',
  requireAuth,
  requireStore('complaints.decide'),
  writeLimiter,
  validate(decideComplaintSchema),
  complaint.decideComplaint,
);
// Reviews of the store (P7.5): every status for its managers and owner, who may report one to the platform.
storesRouter.get(
  '/:storeId/reviews/manage',
  requireAuth,
  requireStore('reviews.manage'),
  validate(listManagedReviewsSchema, 'query'),
  reviews.listStoreReviews,
);
storesRouter.post(
  '/:storeId/reviews/:reviewId/report',
  requireAuth,
  requireStore('reviews.manage'),
  writeLimiter,
  validate(reportReviewSchema),
  reviews.reportReview,
);
// The WhatsApp inbox (P7-B.3b) and the chat page (P16): every chat of the café, with its history; replies only to
// chats a customer handed to the café with "Message the café".
storesRouter.get(
  '/:storeId/chats',
  requireAuth,
  requireStore('chat.reply'),
  validate(chatListQuerySchema, 'query'),
  chat.listChats,
);
storesRouter.get(
  '/:storeId/chats/:chatId/messages',
  requireAuth,
  requireStore('chat.reply'),
  validate(chatThreadQuerySchema, 'query'),
  chat.chatThread,
);
storesRouter.get(
  '/:storeId/chats/:chatId/media/:messageId',
  requireAuth,
  requireStore('chat.reply'),
  chat.getChatMedia,
);
// A member's photo for a chat (P16 PR 07): uploaded as a store's photo is, but private; sent by the reply.
storesRouter.post(
  '/:storeId/chats/:chatId/photo-uploads',
  requireAuth,
  requireStore('chat.reply'),
  uploadLimiter,
  validate(createUploadSchema),
  chat.createChatPhoto,
);
storesRouter.put(
  CHAT_PHOTO_FILE_ROUTE,
  requireAuth,
  requireStore('chat.reply'),
  writeLimiter,
  express.raw({ type: () => true, limit: MEDIA_UPLOAD.maxBytes }),
  chat.putChatPhoto,
);
storesRouter.post(
  '/:storeId/chats/:chatId/photo-uploads/:uploadId/complete',
  requireAuth,
  requireStore('chat.reply'),
  writeLimiter,
  chat.completeChatPhotoUpload,
);
storesRouter.get(
  '/:storeId/chats/:chatId/photo-uploads/:uploadId',
  requireAuth,
  requireStore('chat.reply'),
  chat.getChatPhotoUpload,
);
storesRouter.post(
  '/:storeId/chats/:chatId/messages',
  requireAuth,
  requireStore('chat.reply'),
  writeLimiter,
  validate(chatReplySchema),
  chat.replyToChat,
);
storesRouter.post(
  '/:storeId/chats/:chatId/release',
  requireAuth,
  requireStore('chat.reply'),
  writeLimiter,
  validate(chatReleaseSchema),
  chat.releaseChat,
);
// Pre-orders (P7-B.5): a store's order windows and their dated runs, for its managers and owner.
storesRouter.get(
  '/:storeId/order-windows',
  requireAuth,
  requireStore('preorders.manage'),
  orderWindow.listOrderWindows,
);
storesRouter.get(
  '/:storeId/order-windows/:windowId',
  requireAuth,
  requireStore('preorders.manage'),
  orderWindow.getOrderWindow,
);
storesRouter.post(
  '/:storeId/order-windows',
  requireAuth,
  requireStore('preorders.manage'),
  writeLimiter,
  validate(saveOrderWindowSchema),
  orderWindow.createOrderWindow,
);
storesRouter.patch(
  '/:storeId/order-windows/:windowId',
  requireAuth,
  requireStore('preorders.manage'),
  writeLimiter,
  validate(saveOrderWindowSchema),
  orderWindow.updateOrderWindow,
);
storesRouter.delete(
  '/:storeId/order-windows/:windowId',
  requireAuth,
  requireStore('preorders.manage'),
  writeLimiter,
  orderWindow.deleteOrderWindow,
);
storesRouter.patch(
  '/:storeId/order-windows/:windowId/runs/:runId',
  requireAuth,
  requireStore('preorders.manage'),
  writeLimiter,
  validate(changeOrderWindowRunSchema),
  orderWindow.changeOrderWindowRun,
);
// The board's Pre-orders lane (P7-B.5): any staff member reads the runs and cooks the batch.
storesRouter.get(
  '/:storeId/order-window-runs',
  requireAuth,
  requireStore('orders.view'),
  orders.listStoreRuns,
);
storesRouter.get(
  '/:storeId/order-window-runs/:runId/prep-list',
  requireAuth,
  requireStore('orders.view'),
  orders.getPrepList,
);
storesRouter.post(
  '/:storeId/order-window-runs/:runId/transition',
  requireAuth,
  requireStore('orders.transition'),
  writeLimiter,
  validate(transitionRunSchema),
  orders.transitionRun,
);
// The banner's posted slides (P7-B.4): today's special, a holiday, an announcement, a promotion.
storesRouter.get(
  '/:storeId/announcements',
  requireAuth,
  requireStore('announcements.manage'),
  announcements.listAnnouncements,
);
storesRouter.post(
  '/:storeId/announcements',
  requireAuth,
  requireStore('announcements.manage'),
  writeLimiter,
  validate(createAnnouncementSchema),
  announcements.createAnnouncement,
);
storesRouter.patch(
  '/:storeId/announcements/:announcementId',
  requireAuth,
  requireStore('announcements.manage'),
  writeLimiter,
  validate(updateAnnouncementSchema),
  announcements.updateAnnouncement,
);
storesRouter.delete(
  '/:storeId/announcements/:announcementId',
  requireAuth,
  requireStore('announcements.manage'),
  writeLimiter,
  announcements.deleteAnnouncement,
);
// Opening hours (P2.4): the week is replaced whole; exceptions are added and removed one at a time.
storesRouter.put(
  '/:storeId/hours',
  requireAuth,
  requireStore('hours.edit'),
  writeLimiter,
  validate(setStoreHoursSchema),
  store.setStoreHours,
);
storesRouter.post(
  '/:storeId/schedule-exceptions',
  requireAuth,
  requireStore('hours.edit'),
  writeLimiter,
  validate(createExceptionSchema),
  store.createScheduleException,
);
storesRouter.delete(
  '/:storeId/schedule-exceptions/:exceptionId',
  requireAuth,
  requireStore('hours.edit'),
  writeLimiter,
  store.deleteScheduleException,
);
storesRouter.get(
  '/:storeId/audit',
  requireAuth,
  requireStore('audit.store'),
  validate(auditQuerySchema, 'query'),
  admin.listStoreAudit,
);
// Analytics (P7.1): read from the rollups and the ledger over a bounded range, never cached.
storesRouter.get(
  '/:storeId/analytics/summary',
  requireAuth,
  requireStore('analytics.store'),
  validate(analyticsSummaryQuerySchema, 'query'),
  analytics.getSummary,
);
storesRouter.get(
  '/:storeId/analytics/items',
  requireAuth,
  requireStore('analytics.store'),
  validate(analyticsItemsQuerySchema, 'query'),
  analytics.getItems,
);
storesRouter.get(
  '/:storeId/analytics/hours',
  requireAuth,
  requireStore('analytics.store'),
  validate(analyticsRangeQuerySchema, 'query'),
  analytics.getHours,
);
storesRouter.get(
  '/:storeId/analytics/payouts',
  requireAuth,
  requireStore('analytics.store'),
  validate(analyticsRangeQuerySchema, 'query'),
  analytics.getPayouts,
);
storesRouter.get(
  '/:storeId/analytics/export.csv',
  requireAuth,
  requireStore('analytics.store'),
  validate(analyticsRangeQuerySchema, 'query'),
  analytics.exportCsv,
);
// The team (P2.2): a manager manages staff; acting on a manager also needs team.manageManagers (team.controller.ts).
storesRouter.get('/:storeId/members', requireAuth, requireStore('team.manageStaff'), team.listTeam);
storesRouter.post(
  '/:storeId/invites',
  requireAuth,
  requireStore('team.manageStaff'),
  writeLimiter,
  validate(createInviteSchema),
  team.createInvite,
);
storesRouter.delete(
  '/:storeId/invites/:inviteId',
  requireAuth,
  requireStore('team.manageStaff'),
  writeLimiter,
  team.revokeInvite,
);
storesRouter.delete(
  '/:storeId/members/:membershipId',
  requireAuth,
  requireStore('team.manageStaff'),
  writeLimiter,
  team.removeMember,
);
// A STAFF or MANAGER member leaves the store: their own membership, no id to pass.
storesRouter.delete(
  '/:storeId/membership',
  requireAuth,
  requireStore('team.leave'),
  writeLimiter,
  team.leaveStore,
);
// Pause and resume (P2.5): staff, managers, the owner, and an admin as support.
storesRouter.post(
  '/:storeId/pause',
  requireAuth,
  requireStore('store.pause'),
  writeLimiter,
  validate(pauseStoreSchema),
  store.pauseStore,
);
storesRouter.post(
  '/:storeId/resume',
  requireAuth,
  requireStore('store.pause'),
  writeLimiter,
  store.resumeStore,
);
// The menu editor (P3.4): managers and the owner; the brand's owner also edits the template's menu.
storesRouter.get(
  '/:storeId/menu-items',
  requireAuth,
  requireStore('menu.edit'),
  menu.listMenuItems,
);
storesRouter.post(
  '/:storeId/menu-items',
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  validate(createMenuItemSchema),
  menu.createMenuItem,
);
storesRouter.post(
  '/:storeId/menu-items/import',
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  validate(importMenuItemsSchema, 'body', 'items'),
  menu.importMenuItems,
);
storesRouter.post(
  '/:storeId/menu-items/bulk',
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  validate(bulkAvailabilitySchema),
  menu.setAvailability,
);
storesRouter.put(
  '/:storeId/menu-items/order',
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  validate(reorderMenuSchema),
  menu.reorderMenu,
);
storesRouter.patch(
  '/:storeId/menu-items/:itemId',
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  validate(updateMenuItemSchema),
  menu.updateMenuItem,
);
storesRouter.delete(
  '/:storeId/menu-items/:itemId',
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  menu.archiveMenuItem,
);
// Modifier groups (P3.2): whoever edits the menu. A group is saved whole, with its options.
storesRouter.get(
  '/:storeId/modifier-groups',
  requireAuth,
  requireStore('menu.edit'),
  modifiers.listModifierGroups,
);
storesRouter.post(
  '/:storeId/modifier-groups',
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  validate(saveModifierGroupSchema),
  modifiers.createModifierGroup,
);
storesRouter.patch(
  '/:storeId/modifier-groups/:groupId',
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  validate(saveModifierGroupSchema),
  modifiers.updateModifierGroup,
);
storesRouter.delete(
  '/:storeId/modifier-groups/:groupId',
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  modifiers.archiveModifierGroup,
);
storesRouter.put(
  '/:storeId/menu-items/:itemId/modifier-groups',
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  validate(setItemModifierGroupsSchema),
  modifiers.setItemModifierGroups,
);
// Costs and expenses (P7.2): managers and the owner; a brand template's costs are its branches' defaults.
storesRouter.get('/:storeId/costs', requireAuth, requireStore('costs.edit'), cost.listCosts);
storesRouter.put(
  '/:storeId/costs',
  requireAuth,
  requireStore('costs.edit'),
  writeLimiter,
  validate(setCostSchema),
  cost.setCost,
);
storesRouter.get(
  '/:storeId/expenses',
  requireAuth,
  requireStore('costs.edit'),
  validate(expensesQuerySchema, 'query'),
  cost.listExpenses,
);
storesRouter.post(
  '/:storeId/expenses',
  requireAuth,
  requireStore('costs.edit'),
  writeLimiter,
  validate(addExpenseSchema),
  cost.addExpense,
);
storesRouter.delete(
  '/:storeId/expenses/:expenseId',
  requireAuth,
  requireStore('costs.edit'),
  writeLimiter,
  cost.deleteExpense,
);
// Stock (P3.4, P3.5): managers and the owner, and staff while the store lets them (stock.update).
storesRouter.patch(
  '/:storeId/menu-items/:itemId/stock',
  requireAuth,
  requireStore('stock.update'),
  writeLimiter,
  validate(adjustStockSchema),
  stock.adjustStock,
);
storesRouter.get('/:storeId/stock', requireAuth, requireStore('stock.update'), stock.listStock);
storesRouter.get(
  '/:storeId/stock-movements',
  requireAuth,
  requireStore('stock.update'),
  validate(stockMovementsQuerySchema, 'query'),
  stock.listStockMovements,
);
// A branch's profile and whether it is public (P3.1, D6): managers edit the profile; only the owner publishes.
// The manage screen's own reads: the public ones serve only ACTIVE stores, and a DRAFT branch is managed too.
storesRouter.get(
  '/:storeId/manage',
  requireAuth,
  requireStore('store.profile'),
  store.getManagedStore,
);
storesRouter.get(
  '/:storeId/manage/hours',
  requireAuth,
  requireStore('hours.edit'),
  store.getManagedHours,
);
storesRouter.patch(
  '/:storeId/profile',
  requireAuth,
  requireStore('store.profile'),
  writeLimiter,
  validate(updateStoreProfileSchema),
  store.updateStoreProfile,
);
storesRouter.post(
  '/:storeId/publish',
  requireAuth,
  requireStore('store.publish'),
  writeLimiter,
  store.publishStore,
);
storesRouter.post(
  '/:storeId/unpublish',
  requireAuth,
  requireStore('store.publish'),
  writeLimiter,
  store.unpublishStore,
);
// The owner deletes a branch (an archive, final): the typed name, then a second step. The email-code limiters are the
// same instances as POST /me/email/verified's, so guesses at either count together.
storesRouter.post(
  '/:storeId/archive',
  requireAuth,
  requireStore('store.archive'),
  writeLimiter,
  emailCodeLimiter,
  emailCodeHourlyLimiter,
  validate(archiveSchema),
  store.archiveStore,
);

// Photo uploads (P3.3): whoever edits the menu (the template's owner too). The bytes go straight to storage; in local
// mode to the PUT below, the one route whose body may exceed the JSON limit (app.ts exempts it by path).
storesRouter.post(
  '/:storeId/media/uploads',
  requireAuth,
  requireStore('menu.edit'),
  uploadLimiter,
  validate(createUploadSchema),
  media.createUpload,
);
storesRouter.put(
  MEDIA_FILE_ROUTE,
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  express.raw({ type: () => true, limit: MEDIA_UPLOAD.maxBytes }),
  media.putFile,
);
storesRouter.post(
  '/:storeId/media/uploads/:uploadId/complete',
  requireAuth,
  requireStore('menu.edit'),
  writeLimiter,
  media.completeUpload,
);
storesRouter.get(
  '/:storeId/media/uploads/:uploadId',
  requireAuth,
  requireStore('menu.edit'),
  media.getUpload,
);
