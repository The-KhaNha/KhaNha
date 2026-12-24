import { ADMIN_RECON_LIST_MAX } from '../schemas/limits';
import type { ListReconExceptionsQuery, ListRefundsQuery } from '../schemas/recon.schema';
import type { RequestContext } from '../types/auth';
import type { Tables } from '../types/database';
import { notFound, refundProcessed } from '../utils/errors';
import { isUuid } from '../utils/ids';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';

// Admin's view of reconciliation (P5.10; no screen until P7.4). Read and written with the secret key; the writes go
// through SQL functions that set the actor, so each leaves its audit row.

export async function listExceptions(
  status: ListReconExceptionsQuery['status'] = 'open',
): Promise<Tables<'recon_exceptions'>[]> {
  const query = supabaseAdmin.from('recon_exceptions').select('*');
  const { data } = await (
    status === 'open'
      ? query.is('resolved_at', null).order('created_at', { ascending: false })
      : query.not('resolved_at', 'is', null).order('resolved_at', { ascending: false })
  )
    .limit(ADMIN_RECON_LIST_MAX)
    .throwOnError();
  return data;
}

/** Resolves an open exception with a note; `repeated` for one already resolved, which changes nothing. */
export async function resolveException(
  id: string,
  note: string,
  ctx: RequestContext,
): Promise<{ exception: Tables<'recon_exceptions'>; repeated: boolean }> {
  if (!isUuid(id)) throw notFound('Exception not found.');
  try {
    const { data: changed } = await supabaseAdmin
      .rpc('resolve_recon_exception', {
        p_id: id,
        p_note: note,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    const { data: exception } = await supabaseAdmin
      .from('recon_exceptions')
      .select('*')
      .eq('id', id)
      .single()
      .throwOnError();
    return { exception, repeated: !changed };
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Exception not found.');
    throw err;
  }
}

export async function listRefunds(state: ListRefundsQuery['state']): Promise<Tables<'refunds'>[]> {
  const query = supabaseAdmin.from('refunds').select('*');
  const { data } = await (state ? query.eq('state', state) : query.neq('state', 'PROCESSED'))
    .order('created_at', { ascending: false })
    .limit(ADMIN_RECON_LIST_MAX)
    .throwOnError();
  return data;
}

/**
 * Sends a MANUAL_REVIEW refund back to the worker. `repeated` for one already REQUESTED or PROCESSING; 404 for an
 * unknown id; 409 INVALID_STATUS_TRANSITION for one PROCESSED.
 */
export async function retryRefund(
  id: string,
  ctx: RequestContext,
): Promise<{ refund: Tables<'refunds'>; repeated: boolean }> {
  if (!isUuid(id)) throw notFound('Refund not found.');
  try {
    const { data: changed } = await supabaseAdmin
      .rpc('retry_refund', { p_refund_id: id, p_actor: ctx.actor, p_request_id: ctx.requestId })
      .throwOnError();
    const { data: refund } = await supabaseAdmin
      .from('refunds')
      .select('*')
      .eq('id', id)
      .single()
      .throwOnError();
    return { refund, repeated: !changed };
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Refund not found.');
    if (raisedByDatabase(err, 'INVALID_STATUS_TRANSITION')) throw refundProcessed();
    throw err;
  }
}
