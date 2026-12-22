import { cached, invalidate, PUBLIC_READ_TTL_MS } from '../utils/cache';
import { sourcesOf } from '../domain/orderMachine';
import { isEnabled } from './flags.service';
import type { RequestContext } from '../types/auth';
import { pickupCodeInvalid, pickupCodesOff, pickupLocked } from '../utils/errors';
import { codeMatches, parseQrPayload, pickupCodesOn } from '../utils/pickupCode';
import { selectOrders, type OrderWithDetails } from '../utils/serializers';
import { supabaseAdmin } from '../utils/supabase';

/**
 * The stores among `storeIds` that check the pickup code before handing over (flag `pickup_qr`, per store). Only their
 * customers are given the 6-digit code and QR; elsewhere the customer says the token and staff collect with one tap.
 */
export async function pickupCodeStores(storeIds: string[]): Promise<Set<string>> {
  const unique = [...new Set(storeIds)];
  const on = await Promise.all(unique.map((storeId) => isEnabled('pickup_qr', { storeId })));
  return new Set(unique.filter((_, i) => on[i]));
}

/**
 * A pickup code opens a ready order, or one that expired (a late collection) within the last day, counted from its
 * pickup deadline (expire_pickup_windows expires it within a minute of it): a wrong code bumps updated_at, so that
 * would keep an order open for ever. An order that expired before deadlines were recorded counts from updated_at.
 */
const EXPIRED_LOOKBACK_HOURS = 24;
/** Orders read per page while comparing codes, and the cap on the counter screen's tokens. */
const CANDIDATES_PAGE = 500;

/** A wrong code counts against an order no more than this before only MANUAL collects it (collect_order). */
const LOCKOUT_FAILURES = 5;

/**
 * POST /api/stores/:storeId/orders/verify-pickup (P6.2): every order at this store that the code (or the scanned QR)
 * opens. Six digits are a small space, so two ready orders can share a code; staff then choose by the token the
 * customer shows. Anything else (a wrong code, another store's order, one already collected) is the same 400.
 *
 * A scanned QR names one order, so it is judged as collect judges a code: a locked order is 423, and a wrong code
 * counts against the order (collect_order, which only counts here and never collects). A typed code names no order,
 * so the per-user limiter is its brake; a locked order never matches one.
 */
export async function verifyPickup(
  storeId: string,
  typed: string,
  ctx: RequestContext,
): Promise<OrderWithDetails[]> {
  // No secret here: no code can match, so say so rather than 'wrong code' on every try.
  if (!pickupCodesOn()) throw pickupCodesOff();
  const scanned = parseQrPayload(typed);
  const since = new Date(Date.now() - EXPIRED_LOOKBACK_HOURS * 3600 * 1000).toISOString();
  // The day's window in the query; pages in a stable order so a ready order is never cut off by a pile of expired ones.
  const rows: { id: string; pickup_failed_attempts: number }[] = [];
  for (let from = 0; ; from += CANDIDATES_PAGE) {
    let page = supabaseAdmin
      .from('orders')
      .select('id, pickup_failed_attempts')
      .eq('store_id', storeId)
      .or(
        `status.eq.READY,and(status.eq.EXPIRED,pickup_deadline.gte."${since}"),and(status.eq.EXPIRED,pickup_deadline.is.null,updated_at.gte."${since}")`,
      )
      .order('id')
      .range(from, from + CANDIDATES_PAGE - 1);
    if (scanned) page = page.eq('id', scanned.orderId);
    const { data } = await page.throwOnError();
    rows.push(...data);
    if (data.length < CANDIDATES_PAGE) break;
  }
  if (scanned) {
    const [row] = rows;
    if (!row) throw pickupCodeInvalid();
    if (row.pickup_failed_attempts >= LOCKOUT_FAILURES) throw pickupLocked();
    if (!codeMatches(row.id, scanned.code)) {
      await countWrongCode(row.id, ctx);
      throw pickupCodeInvalid();
    }
  }
  const code = scanned?.code ?? typed;
  // Every candidate is compared, match or not, so the time taken does not say which order matched.
  const ids = rows
    .filter((row) => row.pickup_failed_attempts < LOCKOUT_FAILURES && codeMatches(row.id, code))
    .map((row) => row.id);
  if (ids.length === 0) throw pickupCodeInvalid();
  const { data: orders } = await selectOrders().in('id', ids).throwOnError();
  return orders;
}

/** collect_order with a wrong code: counts it against the order under its lock, and collects nothing. */
async function countWrongCode(orderId: string, ctx: RequestContext): Promise<void> {
  await supabaseAdmin
    .rpc('collect_order', {
      p_order_id: orderId,
      p_method: 'QR',
      p_code_ok: false,
      p_from_statuses: sourcesOf('COLLECTED', 'STAFF'),
      p_actor: ctx.actor,
      p_request_id: ctx.requestId,
    })
    .throwOnError();
}

const displayKey = (storeId: string) => `store_display:${storeId}`;

/**
 * GET /api/stores/:storeRef/display: the counter screen's READY tokens of the current business day, the earliest
 * placed first. Only today's: tokens restart each day, so yesterday's uncollected A-017 would otherwise tell today's
 * A-017 their order is ready. Public, so cached for PUBLIC_READ_TTL_MS; the API's own moves clear it
 * (invalidateStoreDisplay), a move by the worker shows within it.
 */
export function storeDisplayTokens(store: { id: string; timezone: string }): Promise<string[]> {
  return cached(displayKey(store.id), PUBLIC_READ_TTL_MS, async () => {
    // The database's own rule for the day (it rolls over at 04:00 store-local), not a copy of it here.
    const { data: today } = await supabaseAdmin
      .rpc('business_date', { p_at: new Date().toISOString(), p_timezone: store.timezone })
      .throwOnError();
    const { data } = await supabaseAdmin
      .from('orders')
      .select('pickup_token')
      .eq('store_id', store.id)
      .eq('status', 'READY')
      .eq('business_date', today)
      .not('pickup_token', 'is', null)
      // Placement order: a wrong code (which bumps updated_at) must not move a token to the back.
      .order('created_at', { ascending: true })
      .limit(CANDIDATES_PAGE)
      .throwOnError();
    return data.flatMap((row) => (row.pickup_token ? [row.pickup_token] : []));
  });
}

export function invalidateStoreDisplay(storeId: string): void {
  invalidate(displayKey(storeId));
}
