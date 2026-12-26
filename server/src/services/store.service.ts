import { STORE_LIST_MAX } from '../schemas/limits';
import type { UpdateStoreProfileInput } from '../schemas/store.schema';
import type {
  ManageStoreResponseDto,
  ManagedStoreDto,
  PublishMissing,
  StoreRatingDto,
  StoreSummaryDto,
} from '../types/api';
import type { RequestContext } from '../types/auth';
import type { Tables, TablesUpdate } from '../types/database';
import { cached, invalidate, PUBLIC_READ_TTL_MS } from '../utils/cache';
import { AppError, notFound, storeNotReady, validationError } from '../utils/errors';
import { isUuid } from '../utils/ids';
import { logger } from '../utils/logger';
import { STORE_SLUG_PATTERN } from '../schemas/store.schema';
import { computeOpenState, getSchedules, toOpenFields } from './schedule.service';
import { toManagedStoreDto, toStoreSummaryDto, type StoreWithBrand } from '../utils/serializers';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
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
    const [schedules, ratings] = await Promise.all([getSchedules(ids), storeRatings(ids)]);
    return data.map((store) =>
      toStoreSummaryDto(
        store,
        toOpenFields(
          computeOpenState(store, schedules.get(store.id) ?? { hours: [], exceptions: [] }),
        ),
        ratings.get(store.id) ?? null,
      ),
    );
  });
  return area === undefined ? all : all.filter((store) => store.area === area);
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
} as const satisfies Record<
  Exclude<keyof UpdateStoreProfileInput, 'imageUploadId'>,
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
