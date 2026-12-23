import type { QueryData } from '@supabase/supabase-js';
import { accessFor, can } from '../domain/permissions';
import { mediaStore } from '../integrations/media';
import type {
  DecideComplaintInput,
  ListComplaintsQuery,
  OfficerComplaintInput,
  OrderComplaintInput,
  ResolveComplaintInput,
} from '../schemas/complaint.schema';
import { COMPLAINT_PHOTO_UPLOADS_PER_DAY, OPEN_COMPLAINTS_MAX } from '../schemas/limits';
import type { CreateUploadInput } from '../schemas/media.schema';
import type { AuthUser, RequestContext } from '../types/auth';
import {
  complaintAnswered,
  complaintExists,
  complaintWindowClosed,
  notFound,
  tooManyComplaints,
  uploadInvalid,
} from '../utils/errors';
import { isUuid } from '../utils/ids';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import * as media from './media.service';
import { aggregateOpenedBy } from './order.service';
import { getStoreById } from './store.service';

/** The most rows one list returns (docs/CONFIGURATION.md, platform constant); none is paginated. */
const COMPLAINT_LIST_MAX = 200;

// Every answer is the whole complaint; the serializers decide who sees which of it.
const selectComplaints = () =>
  supabaseAdmin.from('complaints').select(
    `id, user_id, store_id, kind, body, status, escalation_reason, store_note, resolution, resolution_note, created_at,
     resolved_at,
     customer:profiles!complaints_user_id_fkey (name),
     order:orders (id, order_number, pickup_token, store_name, store_id),
     photo:media_uploads (id, status, variants)`,
  );

export type ComplaintRow = QueryData<ReturnType<typeof selectComplaints>>[number];

async function getComplaint(id: string): Promise<ComplaintRow> {
  const { data } = await selectComplaints().eq('id', id).single().throwOnError();
  return data;
}

/** POST /api/orders/:id/complaints: to the order's store, within complaint_window_hours of collection. */
export const reportOrder = (
  user: AuthUser,
  orderId: string,
  input: OrderComplaintInput,
  ctx: RequestContext,
) => open(user, { ...input, orderId }, true, ctx);

/**
 * The order's complaint (one per order) that this very WhatsApp message opened, when a try of it already did: the
 * chat's retry of one message. It is matched by the request id its first try recorded on `complaint.opened`, so the
 * same words written on the website, or to the grievance officer, are never it (review of #340). Says whether the store
 * has it, or an admin took it for REVIEW_LIMIT; null when no try of this message opened one.
 */
export async function orderComplaintOpenedBy(
  userId: string,
  orderId: string,
  body: string,
  requestId: string | null,
): Promise<{ toStore: boolean } | null> {
  if (!requestId) return null;
  const { data } = await supabaseAdmin
    .from('complaints')
    .select('id, store_id')
    .eq('user_id', userId)
    .eq('order_id', orderId)
    .eq('body', body)
    // The order's complaint as open_complaint counts it: the store's, or one an admin took for REVIEW_LIMIT.
    .or('store_id.not.is.null,escalation_reason.eq.REVIEW_LIMIT')
    .throwOnError();
  if (data.length === 0) return null;
  const opener = await aggregateOpenedBy(
    'complaint.opened',
    data.map((c) => c.id),
    requestId,
  );
  const mine = data.find((c) => c.id === opener);
  return mine ? { toStore: mine.store_id !== null } : null;
}

/** POST /api/me/complaints: to the grievance officer. */
export const writeToOfficer = (user: AuthUser, input: OfficerComplaintInput, ctx: RequestContext) =>
  open(user, input, false, ctx);

async function open(
  user: AuthUser,
  { kind, body, orderId }: OfficerComplaintInput,
  toStore: boolean,
  ctx: RequestContext,
): Promise<ComplaintRow> {
  if (orderId !== undefined && !isUuid(orderId)) throw notFound('Order not found.');
  try {
    const { data: id } = await supabaseAdmin
      .rpc('open_complaint', {
        p_user_id: user.id,
        p_to_store: toStore,
        p_kind: kind,
        p_body: body,
        p_order_id: orderId,
        p_max_open: OPEN_COMPLAINTS_MAX,
        p_actor: ctx.actor,
        // A job-originated write (the WhatsApp chat) may have no request: recorded null, as other jobs record it.
        p_request_id: ctx.requestId || undefined,
      })
      .throwOnError();
    return await getComplaint(id);
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Order not found.');
    if (raisedByDatabase(err, 'COMPLAINT_WINDOW_CLOSED')) throw complaintWindowClosed();
    if (raisedByDatabase(err, 'COMPLAINT_EXISTS')) throw complaintExists();
    if (raisedByDatabase(err, 'COMPLAINT_LIMIT')) throw tooManyComplaints(OPEN_COMPLAINTS_MAX);
    throw err;
  }
}

/** The caller's own complaints, newest first. */
export async function listOwnComplaints(userId: string): Promise<ComplaintRow[]> {
  const { data } = await selectComplaints()
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(COMPLAINT_LIST_MAX)
    .throwOnError();
  return data;
}

/** A store's complaints, after requireStore('complaints.decide'): one that went straight to an admin is never here. */
export const listStoreComplaints = (storeId: string, status: ListComplaintsQuery['status']) =>
  workList(selectComplaints().eq('store_id', storeId), status);

/** Every complaint that reached an admin, after requireAdmin; one still with its store is not here yet. */
export const listEscalatedComplaints = (status: ListComplaintsQuery['status']) =>
  workList(selectComplaints().not('escalated_at', 'is', null), status);

async function workList(
  query: ReturnType<typeof selectComplaints>,
  status: ListComplaintsQuery['status'] = 'open',
): Promise<ComplaintRow[]> {
  const { data } = await (
    status === 'open'
      ? // OPEN before ESCALATED, so what a store can still answer is never cut off by what it cannot.
        query
          .neq('status', 'RESOLVED')
          .order('status', { ascending: false })
          .order('created_at', { ascending: true })
      : query.eq('status', 'RESOLVED').order('resolved_at', { ascending: false })
  )
    .limit(COMPLAINT_LIST_MAX)
    .throwOnError();
  return data;
}

/**
 * Answers a complaint: a store its own open one (`storeId`), an admin an escalated one (`storeId` null). `repeated` is
 * the same answer again, which changes nothing. Another store's complaint is 404, one already answered 409.
 */
export async function answerComplaint(
  id: string,
  storeId: string | null,
  { decision, note }: DecideComplaintInput | ResolveComplaintInput,
  ctx: RequestContext,
): Promise<{ complaint: ComplaintRow; repeated: boolean }> {
  if (!isUuid(id)) throw notFound('Complaint not found.');
  try {
    const { data: changed } = await supabaseAdmin
      .rpc('answer_complaint', {
        p_complaint_id: id,
        p_decision: decision,
        p_store_id: storeId ?? undefined,
        p_note: note,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    return { complaint: await getComplaint(id), repeated: !changed };
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Complaint not found.');
    if (raisedByDatabase(err, 'INVALID_STATUS_TRANSITION')) throw complaintAnswered();
    throw err;
  }
}

/** The caller's own complaint; someone else's, an unknown or a malformed id is 404. */
async function ownComplaint(userId: string, id: string): Promise<ComplaintRow> {
  if (!isUuid(id)) throw notFound('Complaint not found.');
  const { data } = await selectComplaints()
    .eq('id', id)
    .eq('user_id', userId)
    .maybeSingle()
    .throwOnError();
  if (!data) throw notFound('Complaint not found.');
  return data;
}

const photoExists = () => uploadInvalid('This complaint already has a photo.', 'state');

/** Starts the photo of the caller's own unanswered complaint: private, so only complaintPhoto ever hands it out. */
export async function createPhotoUpload(
  userId: string,
  id: string,
  input: CreateUploadInput,
  ctx: RequestContext,
) {
  const complaint = await ownComplaint(userId, id);
  if (complaint.status === 'RESOLVED') throw complaintAnswered();
  if (complaint.photo && complaint.photo.status !== 'FAILED') throw photoExists();
  if (!complaint.order)
    throw uploadInvalid('Only a complaint about an order can have a photo.', 'state');
  // An upload started and never attached is not the complaint's photo, so the check above never sees it: unbounded,
  // one customer could keep the single media worker decoding (security scan F9, 23 December 2026).
  const started = await media.uploadsStartedSince(
    { customerId: userId, complaintId: complaint.id },
    new Date(Date.now() - 24 * 60 * 60 * 1000),
  );
  // ponytail: count then insert, so starts at the same moment can pass the bound by a few (uploadLimiter bounds them);
  // the decode is what costs, and complete refuses it once a photo is attached.
  if (started >= COMPLAINT_PHOTO_UPLOADS_PER_DAY)
    throw uploadInvalid(
      'Too many photos were started for this complaint today. Try again tomorrow.',
      'state',
    );
  return media.createUpload(complaint.order.store_id, input, ctx, complaint.id);
}

const photoOwner = (userId: string, id: string): media.UploadOwner => {
  if (!isUuid(id)) throw notFound('Complaint not found.');
  return { customerId: userId, complaintId: id.toLowerCase() };
};

/** Local mode's photo route, as for a store's photo. */
export const putPhotoFile = (
  userId: string,
  id: string,
  uploadId: string,
  bytes: Buffer,
  contentType: string | undefined,
) => media.putLocalFile(photoOwner(userId, id), uploadId, bytes, contentType);

/**
 * Checks the photo that was sent and puts it on the complaint (attach_complaint_photo). Repeating it finishes a call that
 * failed in between, and changes nothing once it is done.
 */
export async function completePhotoUpload(
  userId: string,
  id: string,
  uploadId: string,
  ctx: RequestContext,
): Promise<ComplaintRow> {
  const owner = photoOwner(userId, id);
  // Completing queues a full decode: only for a photo that can still go on the complaint. A repeat after it was attached
  // still finishes (security scan F9).
  const complaint = await ownComplaint(userId, id);
  // The upload already attached goes on to finish its retry even once the complaint was answered, as before.
  if (complaint.photo?.id !== uploadId.toLowerCase()) {
    if (complaint.status === 'RESOLVED') throw complaintAnswered();
    if (complaint.photo && complaint.photo.status !== 'FAILED') throw photoExists();
  }
  const upload = await media.completeUpload(owner, uploadId, ctx);
  try {
    await supabaseAdmin
      .rpc('attach_complaint_photo', {
        p_complaint_id: id,
        p_user_id: userId,
        p_upload_id: upload.id,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Complaint not found.');
    if (raisedByDatabase(err, 'INVALID_STATUS_TRANSITION')) throw complaintAnswered();
    if (raisedByDatabase(err, 'PHOTO_EXISTS')) throw photoExists();
    if (raisedByDatabase(err, 'UPLOAD_INVALID'))
      throw uploadInvalid('That photo could not be used: send it again.', 'state');
    throw err;
  }
  return getComplaint(id);
}

/**
 * A complaint's photo, for exactly the people who may read the complaint: who wrote it, who decides complaints at its
 * store, and an admin once it was escalated. Everyone else, and a photo not ready or already deleted, is 404.
 */
export async function complaintPhoto(user: AuthUser, id: string): Promise<Buffer> {
  const none = () => notFound('Photo not found.');
  if (!isUuid(id)) throw none();
  const { data } = await supabaseAdmin
    .from('complaints')
    .select('user_id, store_id, escalated_at, photo:media_uploads (status, variants)')
    .eq('id', id)
    .maybeSingle()
    .throwOnError();
  if (data?.photo?.status !== 'PROCESSED') throw none();
  const allowed =
    data.user_id === user.id ||
    (user.role === 'ADMIN' && data.escalated_at !== null) ||
    (data.store_id !== null && (await decidesAt(user, data.store_id)));
  const [variant] = data.photo.variants as media.MediaVariant[];
  const bytes = allowed && variant ? await mediaStore().read(variant.key) : null;
  if (!bytes) throw none();
  return bytes;
}

async function decidesAt(user: AuthUser, storeId: string): Promise<boolean> {
  const store = await getStoreById(storeId);
  const access = accessFor(user, { id: store.id, brandId: store.brand_id }, 'complaints.decide');
  return can(access, 'complaints.decide');
}

/** What a notification about a complaint needs (notification.service.ts); never its text. Null once it is gone. */
export async function complaintFacts(id: string) {
  const { data } = await supabaseAdmin
    .from('complaints')
    .select(
      'id, user_id, store_id, status, resolution, store:stores (name, slug), order:orders (id, order_number, pickup_token)',
    )
    .eq('id', id)
    .maybeSingle()
    .throwOnError();
  return data;
}
