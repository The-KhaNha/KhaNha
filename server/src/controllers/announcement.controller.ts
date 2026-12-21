import type { Request, RequestHandler } from 'express';
import { currentStore, requestContext } from '../middleware/auth';
import type {
  CreateAnnouncementInput,
  UpdateAnnouncementInput,
} from '../schemas/announcement.schema';
import * as announcementService from '../services/announcement.service';
import type { BodyHandler } from '../types/http';

// The banner's posted slides (P7-B.4): a store's, after requireStore('announcements.manage'), and the platform's under
// /api/admin (store_id null). One set of handlers; the route decides the scope.

/** The store the route addresses, or null on the admin routes (no :storeId there). */
const scopeOf = (req: Request): string | null =>
  req.params.storeId === undefined ? null : currentStore(req).id;

/** GET …/announcements: the slides not yet ended, in order. */
export const listAnnouncements: RequestHandler = async (req, res) => {
  res.json({ announcements: await announcementService.listAnnouncements(scopeOf(req)) });
};

/** POST …/announcements: 201 with the slide. */
export const createAnnouncement: BodyHandler<CreateAnnouncementInput> = async (req, res) => {
  const announcement = await announcementService.createAnnouncement(
    scopeOf(req),
    req.body,
    requestContext(req),
  );
  req.log.info({ announcementId: announcement.id }, 'Announcement posted');
  res.status(201).json({ announcement });
};

/** PATCH …/announcements/:announcementId */
export const updateAnnouncement: BodyHandler<UpdateAnnouncementInput> = async (req, res) => {
  res.json({
    announcement: await announcementService.updateAnnouncement(
      scopeOf(req),
      String(req.params.announcementId),
      req.body,
      requestContext(req),
    ),
  });
};

/** DELETE …/announcements/:announcementId: 204, a repeat too. */
export const deleteAnnouncement: RequestHandler = async (req, res) => {
  await announcementService.deleteAnnouncement(
    scopeOf(req),
    String(req.params.announcementId),
    requestContext(req),
  );
  res.status(204).end();
};
