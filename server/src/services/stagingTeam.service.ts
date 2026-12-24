import type { StagingTeamAssignInput } from '../schemas/admin.schema';
import { STORE_LIST_MAX } from '../schemas/limits';
import type { RequestContext } from '../types/auth';
import type { StagingTeamDto } from '../types/api';
import { notFound } from '../utils/errors';
import { logger } from '../utils/logger';
import { toStagingStoreDto } from '../utils/serializers';
import { supabaseAdmin } from '../utils/supabase';
import { audited, setMembership } from './team.service';

// Staging test tooling: an admin puts any account (another admin included) on any store's team at once, with no
// invite. accept_brand_invite refuses an ADMIN as owner (D6); assigning here goes round the invite on purpose, so
// admins can test the staff and manage screens. The routes 404 in production (admin.routes.ts).

/** Every account (admins first, then by name) and every store that is not a brand template, to choose from. */
export async function listStagingTeam(): Promise<StagingTeamDto> {
  const [{ data: people }, { data: stores }] = await Promise.all([
    supabaseAdmin
      .from('profiles')
      .select('id, name, email, role')
      // Postgres sorts an enum in declaration order (CUSTOMER, STAFF, ADMIN): descending puts the admins first.
      .order('role', { ascending: false })
      .order('name')
      .limit(STORE_LIST_MAX + 1)
      .throwOnError(),
    supabaseAdmin
      .from('stores')
      .select('id, name, brand:brands!stores_brand_id_fkey!inner (name)')
      .eq('is_template', false)
      .order('name')
      .limit(STORE_LIST_MAX + 1)
      .throwOnError(),
  ]);
  if (people.length > STORE_LIST_MAX || stores.length > STORE_LIST_MAX)
    logger.warn({ shown: STORE_LIST_MAX }, 'Staging team lists truncated');
  return {
    people: people.slice(0, STORE_LIST_MAX),
    stores: stores.slice(0, STORE_LIST_MAX).map(toStagingStoreDto),
  };
}

/**
 * OWNER sets the store's brand owner, replacing any; MANAGER or STAFF adds the membership or changes its role. Both
 * tables are audited by trigger, which reads the actor from the headers `audited` sets.
 */
export async function assignStagingTeam(
  { userId, storeId, role }: StagingTeamAssignInput,
  ctx: RequestContext,
): Promise<void> {
  const [{ data: person }, { data: store }] = await Promise.all([
    supabaseAdmin.from('profiles').select('id').eq('id', userId).maybeSingle().throwOnError(),
    supabaseAdmin
      .from('stores')
      .select('id, brand_id')
      .eq('id', storeId)
      .eq('is_template', false)
      .maybeSingle()
      .throwOnError(),
  ]);
  if (!person) throw notFound('That account does not exist.');
  if (!store) throw notFound('That store does not exist.');

  if (role === 'OWNER') {
    // The invite closes first: once the brand has an owner it would be a dead link in Restaurants, and one left open
    // would work again if the owner were ever cleared.
    // shortcut: two writes, not one transaction. If the second fails the owner is unchanged, as the error says, and
    // assigning again finishes it. Move both into a SQL function if this ever runs in production.
    await audited(
      supabaseAdmin
        .from('brand_invites')
        .update({ revoked_at: new Date().toISOString() })
        .eq('brand_id', store.brand_id)
        .is('accepted_at', null)
        .is('revoked_at', null),
      ctx,
    ).throwOnError();
    await audited(
      supabaseAdmin.from('brands').update({ owner_id: userId }).eq('id', store.brand_id),
      ctx,
    ).throwOnError();
    return;
  }
  await setMembership(userId, storeId, role, ctx);
}
