import type { RequestHandler } from 'express';
import { currentUser } from '../middleware/auth';
import type { ListNotificationsQuery, PushSubscriptionInput } from '../schemas/notification.schema';
import * as notificationService from '../services/notification.service';
import * as pushService from '../services/push.service';
import type { BodyHandler, QueryHandler } from '../types/http';

/** GET /api/me/notifications: the caller's own, newest first. */
export const listNotifications: QueryHandler<ListNotificationsQuery> = async (req, res) => {
  res.json(await notificationService.listNotifications(currentUser(req).id, req.query.cursor));
};

/** POST /api/me/notifications/read: the inbox was opened. */
export const markNotificationsRead: RequestHandler = async (req, res) => {
  await notificationService.markNotificationsRead(currentUser(req).id);
  res.status(204).end();
};

/** POST /api/me/push-subscriptions: this device, for the caller. */
export const savePushSubscription: BodyHandler<PushSubscriptionInput> = async (req, res) => {
  const subscription = await pushService.savePushSubscription(
    currentUser(req).id,
    req.body,
    req.get('user-agent'),
  );
  req.log.info({ subscriptionId: subscription.id }, 'Push subscription saved');
  res.status(201).json({ subscription });
};

/** DELETE /api/me/push-subscriptions/:id */
export const deletePushSubscription: RequestHandler<{ id: string }> = async (req, res) => {
  await pushService.deletePushSubscription(currentUser(req).id, req.params.id);
  req.log.info({ subscriptionId: req.params.id }, 'Push subscription removed');
  res.status(204).end();
};
