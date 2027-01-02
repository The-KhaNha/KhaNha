import type { RequestHandler, Response } from 'express';
import { currentStore, currentUser, requestContext } from '../middleware/auth';
import type {
  DecideComplaintInput,
  ListComplaintsQuery,
  OfficerComplaintInput,
  OrderComplaintInput,
  ResolveComplaintInput,
} from '../schemas/complaint.schema';
import type { CreateUploadInput } from '../schemas/media.schema';
import * as complaintService from '../services/complaint.service';
import type { BodyHandler, QueryHandler } from '../types/http';
import { toComplaintDto, toHandledComplaintDto } from '../utils/insightSerializers';

// A customer's own words, and who wrote them: never cached by the browser, never logged.
const answer = (res: Response, body: object) => res.set('Cache-Control', 'no-store').json(body);

function opened(
  req: Parameters<RequestHandler>[0],
  res: Response,
  complaint: complaintService.ComplaintRow,
) {
  const { id: complaintId, store_id: storeId, kind, status } = complaint;
  req.log.info(
    { complaintId, orderId: complaint.order?.id, storeId, kind, status },
    'Complaint opened',
  );
  answer(res.status(201), { complaint: toComplaintDto(complaint) });
}

export const reportOrder: BodyHandler<OrderComplaintInput, { id: string }> = async (req, res) =>
  opened(
    req,
    res,
    await complaintService.reportOrder(
      currentUser(req),
      req.params.id,
      req.body,
      requestContext(req),
    ),
  );

export const writeToOfficer: BodyHandler<OfficerComplaintInput> = async (req, res) =>
  opened(
    req,
    res,
    await complaintService.writeToOfficer(currentUser(req), req.body, requestContext(req)),
  );

export const listOwnComplaints: RequestHandler = async (req, res) => {
  const complaints = await complaintService.listOwnComplaints(currentUser(req).id);
  answer(res, { complaints: complaints.map(toComplaintDto) });
};

/** GET /api/stores/:storeId/complaints, after requireStore('complaints.decide'). */
export const listStoreComplaints: QueryHandler<ListComplaintsQuery> = async (req, res) => {
  const complaints = await complaintService.listStoreComplaints(
    currentStore(req).id,
    req.query.status,
  );
  answer(res, { complaints: complaints.map(toHandledComplaintDto) });
};

/** GET /api/admin/complaints, after requireAdmin. */
export const listEscalatedComplaints: QueryHandler<ListComplaintsQuery> = async (req, res) => {
  const complaints = await complaintService.listEscalatedComplaints(req.query.status);
  answer(res, { complaints: complaints.map(toHandledComplaintDto) });
};

type ComplaintParams = { complaintId: string };

/** POST /api/stores/:storeId/complaints/:complaintId/decide, after requireStore('complaints.decide'). */
export const decideComplaint: BodyHandler<
  DecideComplaintInput,
  ComplaintParams & { storeId: string }
> = (req, res) => answerComplaint(req, res, currentStore(req).id);

/** POST /api/admin/complaints/:complaintId/resolve, after requireAdmin. */
export const resolveComplaint: BodyHandler<ResolveComplaintInput, ComplaintParams> = (req, res) =>
  answerComplaint(req, res, null);

async function answerComplaint(
  req: Parameters<BodyHandler<DecideComplaintInput, ComplaintParams>>[0],
  res: Response,
  storeId: string | null,
): Promise<void> {
  const ctx = requestContext(req);
  const { complaint, repeated } = await complaintService.answerComplaint(
    req.params.complaintId,
    storeId,
    req.body,
    ctx,
  );
  req.log.info(
    {
      complaintId: complaint.id,
      storeId: complaint.store_id,
      decision: req.body.decision,
      by: ctx.actor.id,
    },
    repeated ? 'Complaint answer repeated' : 'Complaint answered',
  );
  answer(res, { complaint: toHandledComplaintDto(complaint) });
}

type PhotoParams = { complaintId: string; uploadId: string };

/** POST /api/complaints/:complaintId/photo-uploads: an upload id and where to send the bytes. */
export const createPhotoUpload: BodyHandler<CreateUploadInput, ComplaintParams> = async (
  req,
  res,
) => {
  answer(
    res.status(201),
    await complaintService.createPhotoUpload(
      currentUser(req).id,
      req.params.complaintId,
      req.body,
      requestContext(req),
    ),
  );
};

/** PUT /api/complaints/:complaintId/photo-uploads/:uploadId/file (local mode): the raw bytes. */
export const putPhotoFile: RequestHandler<PhotoParams> = async (req, res) => {
  const body: unknown = req.body;
  await complaintService.putPhotoFile(
    currentUser(req).id,
    req.params.complaintId,
    req.params.uploadId,
    Buffer.isBuffer(body) ? body : Buffer.alloc(0),
    req.headers['content-type'],
  );
  res.status(204).end();
};

/** POST /api/complaints/:complaintId/photo-uploads/:uploadId/complete. */
export const completePhotoUpload: RequestHandler<PhotoParams> = async (req, res) => {
  const { complaintId, uploadId } = req.params;
  const complaint = await complaintService.completePhotoUpload(
    currentUser(req).id,
    complaintId,
    uploadId,
    requestContext(req),
  );
  req.log.info({ complaintId, uploadId }, 'Complaint photo added');
  answer(res, { complaint: toComplaintDto(complaint) });
};

/** GET /api/complaints/:complaintId/photo: the bytes, never a URL anyone else could open. */
export const getPhoto: RequestHandler<ComplaintParams> = async (req, res) => {
  const bytes = await complaintService.complaintPhoto(currentUser(req), req.params.complaintId);
  res.set('Cache-Control', 'private, no-store').type('image/webp').send(bytes);
};
