import express, { Router } from 'express';
import * as complaint from '../controllers/complaint.controller';
import { requireAuth } from '../middleware/auth';
import { uploadLimiter, writeLimiter } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { MEDIA_UPLOAD } from '../schemas/limits';
import { createUploadSchema } from '../schemas/media.schema';

/** A complaint's photo (P7-B.7). Who may read or send it is decided in complaint.service.ts: anyone else gets 404. */
export const complaintRouter = Router();

complaintRouter.use(requireAuth);

complaintRouter.get('/:complaintId/photo', complaint.getPhoto);
complaintRouter.post(
  '/:complaintId/photo-uploads',
  uploadLimiter,
  validate(createUploadSchema),
  complaint.createPhotoUpload,
);
// Local mode only; app.ts lets this path past the JSON body limit.
complaintRouter.put(
  '/:complaintId/photo-uploads/:uploadId/file',
  writeLimiter,
  express.raw({ type: () => true, limit: MEDIA_UPLOAD.maxBytes }),
  complaint.putPhotoFile,
);
complaintRouter.post(
  '/:complaintId/photo-uploads/:uploadId/complete',
  writeLimiter,
  complaint.completePhotoUpload,
);
