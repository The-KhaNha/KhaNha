import type { Complaint, HandledComplaint, UploadTarget } from '../types/api';
import { request } from './api';

export type ComplaintKind = Complaint['kind'];
export type ComplaintInput = { kind: ComplaintKind; body: string };
/** What an answer takes: PUT_RIGHT and DECLINED close it, REFUND_ASKED (a store's alone) hands it to an admin. */
export type Decision = 'PUT_RIGHT' | 'DECLINED' | 'REFUND_ASKED';
export type ComplaintView = 'open' | 'resolved';

const id = encodeURIComponent;
const photoBase = (complaintId: string) => `/complaints/${id(complaintId)}/photo-uploads`;

/** Reports a collected order to its store (409 `COMPLAINT_WINDOW_CLOSED` past the window, `COMPLAINT_EXISTS` twice). */
export async function reportOrder(orderId: string, input: ComplaintInput): Promise<Complaint> {
  const { complaint } = await request<{ complaint: Complaint }>(
    `/orders/${id(orderId)}/complaints`,
    {
      method: 'POST',
      body: input,
    },
  );
  return complaint;
}

/** Writes to the grievance officer: about one of the caller's orders, or about none (`orderId` left out). */
export async function writeToOfficer(
  input: ComplaintInput & { orderId?: string },
): Promise<Complaint> {
  const { complaint } = await request<{ complaint: Complaint }>('/me/complaints', {
    method: 'POST',
    body: input,
  });
  return complaint;
}

export const fetchMyComplaints = async (): Promise<Complaint[]> =>
  (await request<{ complaints: Complaint[] }>('/me/complaints')).complaints;

export const fetchStoreComplaints = async (
  storeId: string,
  status: ComplaintView,
): Promise<HandledComplaint[]> =>
  (
    await request<{ complaints: HandledComplaint[] }>(
      `/stores/${id(storeId)}/complaints?status=${status}`,
    )
  ).complaints;

export async function decideComplaint(
  storeId: string,
  complaintId: string,
  body: { decision: Decision; note?: string },
): Promise<HandledComplaint> {
  const { complaint } = await request<{ complaint: HandledComplaint }>(
    `/stores/${id(storeId)}/complaints/${id(complaintId)}/decide`,
    { method: 'POST', body },
  );
  return complaint;
}

export const fetchEscalated = async (status: ComplaintView): Promise<HandledComplaint[]> =>
  (await request<{ complaints: HandledComplaint[] }>(`/admin/complaints?status=${status}`))
    .complaints;

export async function resolveComplaint(
  complaintId: string,
  body: { decision: 'PUT_RIGHT' | 'DECLINED'; note?: string },
): Promise<HandledComplaint> {
  const { complaint } = await request<{ complaint: HandledComplaint }>(
    `/admin/complaints/${id(complaintId)}/resolve`,
    { method: 'POST', body },
  );
  return complaint;
}

/** The three steps of a complaint's photo: start, send (media.ts `sendPhoto`), complete. Only who wrote it may. */
export const startComplaintPhoto = (complaintId: string, photo: Blob, signal?: AbortSignal) =>
  request<{ uploadId: string; upload: UploadTarget }>(photoBase(complaintId), {
    method: 'POST',
    body: { contentType: photo.type, byteSize: photo.size },
    signal,
  });

export async function completeComplaintPhoto(
  complaintId: string,
  uploadId: string,
  signal?: AbortSignal,
): Promise<Complaint> {
  const { complaint } = await request<{ complaint: Complaint }>(
    `${photoBase(complaintId)}/${id(uploadId)}/complete`,
    { method: 'POST', signal },
  );
  return complaint;
}

/** The picture as bytes, fetched with the session's token: there is no URL that works without it. */
export const fetchComplaintPhoto = (complaintId: string): Promise<Blob> =>
  request<Blob>(`/complaints/${id(complaintId)}/photo`, { asBlob: true });
