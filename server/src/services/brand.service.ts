import { PostgrestError } from '@supabase/supabase-js';
import { LIMITS, STORE_LIST_MAX } from '../schemas/limits';
import {
  namesMatch,
  NEW_STORE_SLUG_PATTERN,
  type ArchiveInput,
  type CreateStoreInput,
} from '../schemas/store.schema';
import type { AuthUser, RequestContext } from '../types/auth';
import type { ManagedStoreDto, MyBrandDto } from '../types/api';
import {
  AppError,
  brandHasOwner,
  menuFull,
  notFound,
  slugTaken,
  validationError,
} from '../utils/errors';
import { isUuid } from '../utils/ids';
import { logger } from '../utils/logger';
import { toManagedStoreDto } from '../utils/serializers';
import type { PushTemplateInput } from '../schemas/menuItem.schema';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { invalidateMenus, MENU_ITEMS_MAX } from './menu.service';
import { confirmSecondStep } from './auth.service';
import { getStore, invalidatePublicReads, OWNER_DELETE_REASON } from './store.service';

/** A brand route is its owner's alone: anyone else, an admin included, gets the 404 of a brand they cannot see. */
export function assertOwnsBrand(brandId: string, user: Pick<AuthUser, 'ownedBrandIds'>): void {
  if (!isUuid(brandId) || !user.ownedBrandIds.includes(brandId.toLowerCase()))
    throw notFound('Brand not found.');
}

/** The brands `user` owns, each with its branches (every status, oldest first) and its template. */
export async function listMyBrands(user: Pick<AuthUser, 'ownedBrandIds'>): Promise<MyBrandDto[]> {
  if (user.ownedBrandIds.length === 0) return [];
  const [{ data: brands }, { data: stores }] = await Promise.all([
    supabaseAdmin
      .from('brands')
      .select('id, name, slug, status')
      .in('id', user.ownedBrandIds)
      .order('name')
      .throwOnError(),
    supabaseAdmin
      .from('stores')
      .select('*')
      .in('brand_id', user.ownedBrandIds)
      .order('created_at')
      .order('id')
      .limit(STORE_LIST_MAX)
      .throwOnError(),
  ]);
  // The cap is a safety valve: say so when it bites, or a branch missing from the list is a silent mystery.
  if (stores.length === STORE_LIST_MAX)
    logger.warn({ shown: STORE_LIST_MAX }, 'Owned stores truncated');
  return brands.map((brand) => {
    const own = stores.filter((store) => store.brand_id === brand.id);
    const template = own.find((store) => store.is_template);
    return {
      ...brand,
      template: template ? toManagedStoreDto(template) : null,
      stores: own.filter((store) => !store.is_template).map(toManagedStoreDto),
    };
  });
}

/** The name as a slug: lower-case ASCII letters and digits, every other run one dash, cut to LIMITS.store.slugMax. */
export function slugFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, LIMITS.store.slugMax)
    .replace(/^-+|-+$/g, '');
}

/**
 * Opens a branch of `brandId` as a DRAFT copy of its template (create_store_from_template). Only the brand's owner may:
 * anyone else, an admin included, gets the 404 of a brand they cannot see.
 */
export async function createStore(
  brandId: string,
  input: CreateStoreInput,
  user: Pick<AuthUser, 'ownedBrandIds'>,
  ctx: RequestContext,
): Promise<ManagedStoreDto> {
  assertOwnsBrand(brandId, user);
  const slug = input.slug ?? slugFromName(input.name);
  if (!NEW_STORE_SLUG_PATTERN.test(slug))
    throw validationError(
      `The name is too short to make a web address: choose one of ${LIMITS.store.slugMin}–${LIMITS.store.slugMax} lower-case letters, digits and dashes.`,
      'slug',
    );
  let storeId: string;
  try {
    const { data } = await supabaseAdmin
      .rpc('create_store_from_template', {
        p_brand_id: brandId.toLowerCase(),
        p_name: input.name,
        p_slug: slug,
        p_area: input.area ?? undefined,
        p_address_line: input.addressLine ?? undefined,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    storeId = data;
  } catch (err) {
    // The one unique column a new branch can collide on (the function rolls back, so nothing is left behind).
    if (err instanceof PostgrestError && err.code === '23505') throw slugTaken();
    // A template past the cap (one older than it) cannot be copied whole.
    if (raisedByDatabase(err, 'MENU_FULL')) throw menuFull(MENU_ITEMS_MAX);
    // The chain was archived (stores_refuse_archived_brand): it takes no new branch.
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Brand not found.');
    throw err;
  }
  return toManagedStoreDto(await getStore(storeId));
}

/**
 * Sends chosen fields of chosen template items to chosen branches (push_template_items): a branch's copy, found by
 * lineage, is overwritten; a branch without one gets a new copy. Only the brand's owner may (anyone else gets 404), and
 * an item or a store outside the brand refuses the whole push. Returns the copies changed or created.
 */
export async function pushTemplate(
  brandId: string,
  input: PushTemplateInput,
  user: Pick<AuthUser, 'ownedBrandIds'>,
  ctx: RequestContext,
): Promise<number> {
  assertOwnsBrand(brandId, user);
  const storeIds = input.storeIds.map((id) => id.toLowerCase());
  let changed: number;
  try {
    const { data } = await supabaseAdmin
      .rpc('push_template_items', {
        p_brand_id: brandId.toLowerCase(),
        p_template_item_ids: input.itemIds.map((id) => id.toLowerCase()),
        p_store_ids: storeIds,
        p_fields: input.fields,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    changed = data;
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND'))
      throw notFound('An item or a store is not part of this brand.');
    // A branch the new copies would take past the cap: the whole push is refused.
    if (raisedByDatabase(err, 'MENU_FULL')) throw menuFull(MENU_ITEMS_MAX);
    throw err;
  }
  storeIds.forEach(invalidateMenus);
  return changed;
}

const branchesOpen = () =>
  new AppError(409, 'INVALID_STATUS_TRANSITION', 'Delete every branch of this chain first.');

/**
 * Archives a chain and its template through archive_brand: an owner's (`ownerId`, else 404) or an admin's of a chain
 * with no owner (`ownerId` undefined, else 409 BRAND_HAS_OWNER). Every branch must be archived first (409
 * INVALID_STATUS_TRANSITION). Returns whether it changed; the template's cached reads go either way, as moveStore's do.
 */
export async function archiveChain(
  brandId: string,
  reason: string,
  ownerId: string | undefined,
  ctx: RequestContext,
): Promise<boolean> {
  const id = brandId.toLowerCase();
  // Read before the write, as moveStore reads the slug: nothing that can fail stands between the commit and the eviction.
  const { data: template } = await supabaseAdmin
    .from('stores')
    .select('id, slug')
    .eq('brand_id', id)
    .eq('is_template', true)
    .maybeSingle()
    .throwOnError();
  const evict = () => template && invalidatePublicReads(template.id, template.slug);
  try {
    const { data } = await supabaseAdmin
      .rpc('archive_brand', {
        p_brand_id: id,
        p_reason: reason,
        p_owner_id: ownerId,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
    evict();
    return data;
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Brand not found.');
    if (raisedByDatabase(err, 'BRAND_HAS_OWNER')) throw brandHasOwner();
    if (raisedByDatabase(err, 'BRANCHES_OPEN')) throw branchesOpen();
    // The write may have committed before its answer was lost.
    evict();
    throw err;
  }
}

/**
 * POST /api/brands/:brandId/archive: the owner archives ("deletes") a chain whose branches are all archived. The typed
 * name must be the chain's, then the second step (confirmSecondStep); a chain already archived answers as it is
 * without a code. Only the brand's owner may: anyone else gets the 404 of a brand they cannot see.
 */
export async function archiveBrand(
  brandId: string,
  input: ArchiveInput,
  user: Pick<AuthUser, 'id' | 'totpAt' | 'ownedBrandIds'>,
  ctx: RequestContext,
): Promise<MyBrandDto> {
  assertOwnsBrand(brandId, user);
  const id = brandId.toLowerCase();
  const { data: brand } = await supabaseAdmin
    .from('brands')
    .select('name, status')
    .eq('id', id)
    .single()
    .throwOnError();
  if (!namesMatch(input.confirmName, brand.name))
    throw validationError("That isn't this chain's name.", 'confirmName');
  if (brand.status !== 'ARCHIVED') {
    // Before the second step, so a refusal never spends an emailed code; archive_brand counts again under its lock.
    const { count } = await supabaseAdmin
      .from('stores')
      .select('id', { count: 'exact', head: true })
      .eq('brand_id', id)
      .eq('is_template', false)
      .neq('status', 'ARCHIVED')
      .throwOnError();
    if ((count ?? 0) > 0) throw branchesOpen();
    await confirmSecondStep(user, input.code);
  }
  await archiveChain(id, OWNER_DELETE_REASON, user.id, ctx);
  const [archived] = await listMyBrands({ ownedBrandIds: [id] });
  if (!archived) throw notFound('Brand not found.');
  return archived;
}
