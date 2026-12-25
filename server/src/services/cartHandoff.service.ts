import { createHash, randomBytes } from 'node:crypto';
import type { Logger } from 'pino';
import type { CartHandoffDto } from '../types/api';
import { notFound } from '../utils/errors';
import { supabaseAdmin } from '../utils/supabase';

// The cart handoff (P7-B PR 26, docs/ARCHITECTURE.md "WhatsApp"): "Review and pay" in the chat becomes a one-time link
// to the website's cart. Only the token's hash is stored; the token lives in the link the chat sent.

/** A new handoff token: 24 random bytes, URL-safe (32 characters). */
export const newHandoffToken = () => randomBytes(24).toString('base64url');

export const hashHandoffToken = (token: string) => createHash('sha256').update(token).digest('hex');

const GONE =
  'This link has been used or has expired. Tap "Review and pay" in the chat for a new one.';

/**
 * The handoff's cart, once: the claim marks it read in the same statement. Unknown, spent, expired and a store no
 * longer trading are the same 404, so a guessed token learns nothing.
 */
export async function claimCartHandoff(token: string): Promise<CartHandoffDto> {
  const { data } = await supabaseAdmin
    .rpc('claim_cart_handoff', { p_token_hash: hashHandoffToken(token) })
    .throwOnError();
  const row = data[0];
  if (!row) throw notFound(GONE);
  return {
    id: row.id,
    store: { id: row.store_id, slug: row.store_slug, name: row.store_name },
    items: row.items as unknown as CartHandoffDto['items'],
  };
}

/** Under the browser's request timeout: payment must not wait on this optional write (saveFirstPhone's reason). */
const RECORD_TIMEOUT_MS = 5000;

/**
 * Records the order a claimed handoff became, so its order page can offer the chat's link. Only a claimed handoff of
 * the order's store, and only once; anything else is ignored. After the order is placed: a failure here costs only
 * the one-tap link (the order page falls back to a link code), so it is logged, never thrown.
 */
export async function recordHandoffOrder(
  handoffId: string,
  orderId: string,
  storeId: string,
  log: Logger,
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('cart_handoffs')
    .update({ order_id: orderId })
    .eq('id', handoffId)
    .eq('store_id', storeId)
    .is('order_id', null)
    .not('read_at', 'is', null)
    .abortSignal(AbortSignal.timeout(RECORD_TIMEOUT_MS));
  if (error) log.warn({ err: error, handoffId, orderId }, 'cart handoff not recorded');
}
