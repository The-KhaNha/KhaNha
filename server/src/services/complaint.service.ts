import type { QueryData } from '@supabase/supabase-js';
import type {
  DecideComplaintInput,
  ListComplaintsQuery,
  OfficerComplaintInput,
  OrderComplaintInput,
  ResolveComplaintInput,
} from '../schemas/complaint.schema';
import { OPEN_COMPLAINTS_MAX } from '../schemas/limits';
import type { AuthUser, RequestContext } from '../types/auth';
import {
  complaintAnswered,
  complaintExists,
  complaintWindowClosed,
  notFound,
  tooManyComplaints,
} from '../utils/errors';
import { isUuid } from '../utils/ids';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';

/** The most rows one list returns (docs/CONFIGURATION.md, platform constant); none is paginated. */
const COMPLAINT_LIST_MAX = 200;

// Every answer is the whole complaint; the serializers decide who sees which of it.
const selectComplaints = () =>
  supabaseAdmin.from('complaints').select(
    `id, user_id, store_id, kind, body, status, escalation_reason, store_note, resolution, resolution_note, created_at,
     resolved_at,
     customer:profiles!complaints_user_id_fkey (name),
     order:orders (id, order_number, pickup_token, store_name)`,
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
        p_request_id: ctx.requestId,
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
