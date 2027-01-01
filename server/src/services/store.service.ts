import { POPULARITY_DAYS, popularityBuckets, type PopularityBucket } from '../domain/discovery';
import { STORE_LIST_MAX } from '../schemas/limits';
import {
  namesMatch,
  type ArchiveInput,
  type UpdateStoreProfileInput,
} from '../schemas/store.schema';
import type {
  ManageStoreResponseDto,
  ManagedStoreDto,
  PublishMissing,
  StoreRatingDto,
  StoreSummaryDto,
} from '../types/api';
import type { AuthUser, RequestContext } from '../types/auth';
import type { Tables, TablesUpdate } from '../types/database';
import { cached, invalidate, PUBLIC_READ_TTL_MS } from '../utils/cache';
import { AppError, notFound, ordersOpen, storeNotReady, validationError } from '../utils/errors';
import { isUuid } from '../utils/ids';
import { logger } from '../utils/logger';
import { STORE_SLUG_PATTERN } from '../schemas/store.schema';
import { computeOpenState, getSchedules, toOpenFields } from './schedule.service';
import { toManagedStoreDto, toStoreSummaryDto, type StoreWithBrand } from '../utils/serializers';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { confirmSecondStep } from './auth.service';
import { invalidateStoreEta } from './eta.service';
import { photoRow } from './media.service';
import { invalidateMenus } from './menu.service';
import { storeRatings } from './review.service';

// Named: brands.template_store_id is a second foreign key between the two tables (P3 PR 01). The policies are
// narrowed to the active one by each query (ACTIVE_POLICY); the serializer still picks it, so a miss costs bytes only.
const STORE_SELECT =
  '*, brand:brands!stores_brand_id_fkey!inner(id, name, slug), policies:cancellation_policies(version, template, rules, is_active)';
const ACTIVE_POLICY = ['policies.is_active', true] as const;

/** The store `id` names, uncached, whatever its status (an unknown id is 404). */
export async function getStore(id: string): Promise<StoreWithBrand> {
  const { data: store } = await supabaseAdmin
    .from('stores')
    .select(STORE_SELECT)
    .eq(...ACTIVE_POLICY)
    .eq('id', id)
    .maybeSingle()
    .throwOnError();
  if (store) return store;
  throw notFound('Store not found.');
}

/** The id a public `:storeRef` names: a uuid is the id itself, anything else is a slug. Cached; an unknown slug is 404. */
export async function resolveStoreRef(ref: string): Promise<string> {
  // One cache entry per store whatever the casing; a uuid-shaped slug is never minted (the seed and P7.4 make slugs).
  if (isUuid(ref)) return ref.toLowerCase();
  if (!STORE_SLUG_PATTERN.test(ref)) throw notFound('Store not found.');
  return cached(`store_ref:${ref}`, PUBLIC_READ_TTL_MS, async () => {
    const { data } = await supabaseAdmin
      .from('stores')
      .select('id')
      .eq('slug', ref)
      .maybeSingle()
      .throwOnError();
    if (!data) throw notFound('Store not found.');
    return data.id;
  });
}

/** A cached store with its shown stars (P7.5), which a review write drops with the entry (invalidateRatings). */
export type CachedStore = StoreWithBrand & { rating: StoreRatingDto | null };

/**
 * One store whatever its status, cached under `store:<id>`; an unknown id is 404. `requireStore` decides who may see
 * a store that is not ACTIVE, so the cache holds every status and each reader filters.
 */
export function getStoreById(id: string): Promise<CachedStore> {
  return cached(`store:${id}`, PUBLIC_READ_TTL_MS, async () => {
    const [{ data }, ratings] = await Promise.all([
      supabaseAdmin
        .from('stores')
        .select(STORE_SELECT)
        .eq(...ACTIVE_POLICY)
        .eq('id', id)
        .maybeSingle()
        .throwOnError(),
      storeRatings([id]),
    ]);
    if (!data) throw notFound('Store not found.');
    return { ...data, rating: ratings.get(id) ?? null };
  });
}

/** One ACTIVE store for the public routes; any other status is 404 like an unknown id. */
export async function getActiveStore(id: string): Promise<CachedStore> {
  const store = await getStoreById(id);
  if (store.status !== 'ACTIVE') throw notFound('Store not found.');
  return store;
}

/** Every ACTIVE store under one key (`stores:list`); `area` narrows it in memory so there is one entry to invalidate. */
export async function listStores(area?: string): Promise<StoreSummaryDto[]> {
  const all = await cached('stores:list', PUBLIC_READ_TTL_MS, async () => {
    const { data } = await supabaseAdmin
      .from('stores')
      .select(STORE_SELECT)
      .eq(...ACTIVE_POLICY)
      .eq('status', 'ACTIVE')
      .order('name')
      .order('id')
      .limit(STORE_LIST_MAX)
      .throwOnError();
    // The cap is a safety valve: say so when it bites, or a store missing from its area's list is a silent mystery.
    if (data.length === STORE_LIST_MAX)
      logger.warn({ shown: STORE_LIST_MAX }, 'Store list truncated');
    // Computed here, so a listed state is at most PUBLIC_READ_TTL_MS old (the entry is rebuilt after that).
    const ids = data.map((store) => store.id);
    const [schedules, ratings, popularity] = await Promise.all([
      getSchedules(ids),
      storeRatings(ids),
      storePopularity(ids),
    ]);
    return data.map((store) =>
      toStoreSummaryDto(
        store,
        toOpenFields(
          computeOpenState(store, schedules.get(store.id) ?? { hours: [], exceptions: [] }),
        ),
        ratings.get(store.id) ?? null,
        popularity.get(store.id) ?? 0,
      ),
    );
  });
  return area === undefined ? all : all.filter((store) => store.area === area);
}

/**
 * Each listed store's popularity bucket (P12) from its collected orders over the last POPULARITY_DAYS business days of
 * the nightly rollup. Inside the list's cached entry: the figure moves once a day, so no write invalidates it.
 */
async function storePopularity(ids: string[]): Promise<Map<string, PopularityBucket>> {
  // Today and the six days before it: exactly POPULARITY_DAYS business dates (no later one exists yet).
  const since = new Date();
  since.setUTCDate(since.getUTCDate() - (POPULARITY_DAYS - 1));
  const { data } = await supabaseAdmin
    .rpc('store_collected_counts', { p_store_ids: ids, p_since: since.toISOString().slice(0, 10) })
    .throwOnError();
  const counts = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const row of data) counts.set(row.store_id, row.collected);
  return popularityBuckets(counts);
}

/** Every cached read a store's profile, status or policy shows in: its row, the public list, and its menus. */
export function invalidateStore(storeId: string): void {
  invalidate(`store:${storeId}`);
  invalidate('stores:list');
  invalidateMenus(storeId);
}

const PROFILE_COLUMN = {
  name: 'name',
  tagline: 'tagline',
  description: 'description',
  area: 'area',
  addressLine: 'address_line',
  contactPhone: 'contact_phone',
  supportWhatsappNumber: 'support_whatsapp_number',
  tags: 'tags',
} as const satisfies Record<
  Exclude<keyof UpdateStoreProfileInput, 'imageUploadId' | 'location'>,
  keyof Tables<'stores'>
>;

/** Edits a store's profile; never its slug or status. stores_changed emits store.changed when a value changed. */
export async function updateStoreProfile(
  storeId: string,
  status: string,
  input: UpdateStoreProfileInput,
  ctx: RequestContext,
): Promise<ManagedStoreDto> {
  // Publishing needed an address; a public store keeps one (unpublish first to clear it).
  if (status === 'ACTIVE' && input.addressLine === null)
    throw validationError('A published store needs an address.', 'addressLine');
  const update: TablesUpdate<'stores'> = {};
  for (const [field, column] of Object.entries(PROFILE_COLUMN)) {
    const value = input[field as keyof typeof PROFILE_COLUMN];
    if (value !== undefined) Object.assign(update, { [column]: value });
  }
  if (input.location !== undefined) {
    const round = (value: number) => Math.round(value * 1e5) / 1e5;
    update.latitude = input.location && round(input.location.lat);
    update.longitude = input.location && round(input.location.lng);
  }
  // A store keeps its widest variant's URL only: the client derives the narrower one from it (lib/photo.ts photoSrcSet).
  const photo = await photoRow(storeId, input.imageUploadId);
  if (photo.image_url !== undefined) update.image_url = photo.image_url;
  let query = supabaseAdmin.from('stores').update(update).eq('id', storeId);
  // Clearing the address only matches a store that is not ACTIVE at write time, so a publish that lands after the
  // check above cannot leave a public store without one.
  if (input.addressLine === null) query = query.neq('status', 'ACTIVE');
  const { data } = await query
    .select('*')
    .maybeSingle()
    // The audit and event triggers read who and which request from these.
    .setHeader('x-actor', JSON.stringify(ctx.actor))
    .setHeader('x-request-id', ctx.requestId)
    .throwOnError();
  if (!data) throw validationError('A published store needs an address.', 'addressLine');
  invalidateStore(storeId);
  return toManagedStoreDto(data);
}

/**
 * Publishes (ACTIVE) or unpublishes (DRAFT) a branch through set_store_status. A store that is not ready is
 * STORE_NOT_READY with what is missing; one an operator suspended or archived is INVALID_STATUS_TRANSITION.
 */
export async function setStoreStatus(
  storeId: string,
  status: 'ACTIVE' | 'DRAFT',
  ctx: RequestContext,
): Promise<ManagedStoreDto> {
  let missing: string[];
  try {
    const { data } = await supabaseAdmin
      .rpc('set_store_status', {
        p_store_id: storeId,
        p_status: status,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    missing = data;
  } catch (err) {
    if (raisedByDatabase(err, 'INVALID_STATUS_TRANSITION'))
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        'This store was suspended or archived. Contact support to bring it back.',
      );
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Store not found.');
    throw err;
  }
  if (missing.length > 0) throw storeNotReady(missing);
  invalidateStore(storeId);
  return toManagedStoreDto(await getStore(storeId));
}

/**
 * The store as its managers see it, uncached and whatever its status (a DRAFT branch or the template too: the public
 * routes serve only ACTIVE stores), with what it still lacks before it can be published.
 */
export async function getManagedStore(storeId: string): Promise<ManageStoreResponseDto> {
  const [store, { data: missing }] = await Promise.all([
    getStore(storeId),
    supabaseAdmin.rpc('store_publish_missing', { p_store_id: storeId }).throwOnError(),
  ]);
  return {
    store: toManagedStoreDto(store),
    brand: store.brand,
    missing: (missing ?? []) as PublishMissing[],
  };
}

/** Every public read a store's status shows in. The slug's id and the ETA are status-blind, but go too: no stale copy. */
export function invalidatePublicReads(storeId: string, slug: string): void {
  invalidateStore(storeId);
  invalidate(`store_ref:${slug}`);
  invalidateStoreEta(storeId);
}

/**
 * Suspends (SUSPENDED), restores (ACTIVE) or archives (ARCHIVED) a branch through set_store_status, with a reason (an
 * admin's, or the owner's delete). Returns whether it changed: a repeat changes nothing. A move the store cannot make is
 * 409 INVALID_STATUS_TRANSITION (archived is final); archiving with orders still open is 409 ORDERS_OPEN; a template or
 * an unknown store is 404. Every public read of the store is evicted, a repeat's too.
 */
export async function moveStore(
  storeId: string,
  status: 'SUSPENDED' | 'ACTIVE' | 'ARCHIVED',
  reason: string,
  ctx: RequestContext,
): Promise<boolean> {
  // Cache keys are lower-case (resolveStoreRef), and the route keeps the caller's casing.
  const id = storeId.toLowerCase();
  // The slug is read before the write, so no read that can fail stands between the commit and the eviction.
  const { data: target } = await supabaseAdmin
    .from('stores')
    .select('slug')
    .eq('id', id)
    .maybeSingle()
    .throwOnError();
  if (!target) throw notFound('Store not found.');
  let changed: boolean;
  try {
    const { data } = await supabaseAdmin
      .rpc('set_store_status', {
        p_store_id: id,
        p_status: status,
        p_reason: reason,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    changed = data;
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Store not found.');
    const open = raisedByDatabase(err, 'ORDERS_OPEN');
    if (open) throw ordersOpen(Number(open.count));
    if (raisedByDatabase(err, 'INVALID_STATUS_TRANSITION'))
      // Archiving never lands here: every status but ARCHIVED may archive, and ARCHIVED again is a repeat.
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        status === 'ACTIVE'
          ? 'Only a suspended store can be restored. An archived store stays archived.'
          : 'Only a live store can be suspended.',
      );
    // The write may have committed before its answer was lost: evict before rethrowing.
    invalidatePublicReads(id, target.slug);
    throw err;
  }
  // A repeat evicts too: a retry repairs an invalidation an earlier call missed.
  invalidatePublicReads(id, target.slug);
  return changed;
}

/** What an owner's delete records as the reason (stores.status_reason, brands.status_reason): the admin console shows it. */
export const OWNER_DELETE_REASON = 'Deleted by the owner.';

/**
 * POST /api/stores/:storeId/archive, after requireStore('store.archive'): the owner deletes a branch, which archives it
 * (final; its orders, ledger and audit stay). The typed name must be the branch's; then, before the code is spent, any
 * open order refuses it (ORDERS_OPEN; set_store_status counts again under the row lock); then the second step
 * (confirmSecondStep). A branch already archived answers as it is, without asking for a code: nothing happens.
 */
export async function archiveStore(
  storeId: string,
  input: ArchiveInput,
  user: Pick<AuthUser, 'id' | 'totpAt'>,
  ctx: RequestContext,
): Promise<{ store: ManagedStoreDto; changed: boolean }> {
  const store = await getStore(storeId);
  if (!namesMatch(input.confirmName, store.name))
    throw validationError("That isn't this branch's name.", 'confirmName');
  if (store.status !== 'ARCHIVED') {
    const { data: open } = await supabaseAdmin
      .rpc('store_open_orders', { p_store_id: storeId })
      .throwOnError();
    if (open > 0) throw ordersOpen(open);
    await confirmSecondStep(user, input.code);
  }
  // Whether this request moved it: of two at once, the database archives once and answers the other false.
  const changed = await moveStore(storeId, 'ARCHIVED', OWNER_DELETE_REASON, ctx);
  return { store: toManagedStoreDto(await getStore(storeId)), changed };
}
