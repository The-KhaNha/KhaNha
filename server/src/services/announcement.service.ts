import type {
  CreateAnnouncementInput,
  UpdateAnnouncementInput,
} from '../schemas/announcement.schema';
import type { RequestContext } from '../types/auth';
import type { AnnouncementDto } from '../types/api';
import type { Tables, TablesUpdate } from '../types/database';
import { announcementLimitReached, notFound, validationError } from '../utils/errors';
import { isUuid } from '../utils/ids';
import { toAnnouncementDto } from '../utils/serializers';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { invalidatePlatformBanner } from './banner.service';
import { photoRow } from './media.service';
import { invalidateMenus, isLiveItem } from './menu.service';

// The banner's posted slides (P7-B.4). `storeId` null is the platform's: an admin's notices on the store list. Every
// query is scoped by it, so another store's slide (or a store's, from the admin routes) is 404.

/** Most slides the editor lists: the top of max_active_announcements' range (its check: 1–10) leaves room. */
const LISTED_MAX = 50;

type Scope = string | null;

/** PostgREST's filter for the scope: `is.null` for the platform's, `eq.<id>` for a store's. */
const scope = (storeId: Scope) => ['store_id', storeId === null ? 'is' : 'eq', storeId] as const;

/** The slides not yet ended (or scheduled), in the banner's order: what the editor manages. Never cached. */
export async function listAnnouncements(storeId: Scope): Promise<AnnouncementDto[]> {
  const { data } = await supabaseAdmin
    .from('announcements')
    .select('*')
    .filter(...scope(storeId))
    .is('deleted_at', null)
    .or(`ends_at.is.null,ends_at.gt.${new Date().toISOString()}`)
    .order('position')
    .order('created_at')
    .limit(LISTED_MAX)
    .throwOnError();
  return data.map(toAnnouncementDto);
}

async function findOwn(storeId: Scope, id: string): Promise<Tables<'announcements'> | null> {
  if (!isUuid(id)) return null;
  const { data } = await supabaseAdmin
    .from('announcements')
    .select('*')
    .eq('id', id)
    .filter(...scope(storeId))
    .maybeSingle()
    .throwOnError();
  return data;
}

/** A slide may open only one of the store's own live items. */
async function refuseOtherItem(storeId: Scope, menuItemId: string | null | undefined) {
  if (!menuItemId || storeId === null) return;
  if (!(await isLiveItem(storeId, menuItemId)))
    throw validationError('That item is not on this store’s menu.', 'menuItemId');
}

/** The input's columns; undefined stays undefined, so an edit changes only what was sent. */
async function toRow(
  storeId: Scope,
  input: UpdateAnnouncementInput,
): Promise<TablesUpdate<'announcements'>> {
  await refuseOtherItem(storeId, input.menuItemId);
  const photo = storeId === null ? {} : await photoRow(storeId, input.imageUploadId);
  return {
    kind: input.kind,
    title: input.title,
    body: input.body,
    menu_item_id: input.menuItemId,
    position: input.position,
    starts_at: input.startsAt,
    ends_at: input.endsAt,
    // The widest variant only, as a store's photo: the client derives the narrower one (lib/photo.ts photoSrcSet).
    image_url: photo.image_url,
  };
}

function afterWrite(storeId: Scope): void {
  if (storeId === null) invalidatePlatformBanner();
  else invalidateMenus(storeId);
}

async function limited<T>(write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    const detail = raisedByDatabase(err, 'ANNOUNCEMENT_LIMIT_REACHED');
    if (detail) throw announcementLimitReached(Number(detail.max));
    throw err;
  }
}

/** A new slide, last in order unless a position is given. */
export async function createAnnouncement(
  storeId: Scope,
  input: CreateAnnouncementInput,
  ctx: RequestContext,
): Promise<AnnouncementDto> {
  const row = await toRow(storeId, input);
  if (row.position === undefined) {
    const { data: last } = await supabaseAdmin
      .from('announcements')
      .select('position')
      .filter(...scope(storeId))
      .is('deleted_at', null)
      .order('position', { ascending: false })
      .limit(1)
      .maybeSingle()
      .throwOnError();
    row.position = last ? Math.min(last.position + 1, 32767) : 0;
  }
  const data = await limited(async () => {
    const { data: saved } = await supabaseAdmin
      .from('announcements')
      .insert({
        ...row,
        kind: input.kind,
        title: input.title,
        store_id: storeId,
        created_by: ctx.actor.id,
      })
      .select('*')
      .single()
      // The audit trigger reads who and which request from these (audit_row_change).
      .setHeader('x-actor', JSON.stringify(ctx.actor))
      .setHeader('x-request-id', ctx.requestId)
      .throwOnError();
    return saved;
  });
  afterWrite(storeId);
  return toAnnouncementDto(data);
}

/** Changes what was sent; a deleted slide, another store's or an unknown id is 404. */
export async function updateAnnouncement(
  storeId: Scope,
  id: string,
  input: UpdateAnnouncementInput,
  ctx: RequestContext,
): Promise<AnnouncementDto> {
  const own = await findOwn(storeId, id);
  if (!own || own.deleted_at) throw notFound('Slide not found.');
  const startsAt = input.startsAt ?? own.starts_at;
  const endsAt = input.endsAt === undefined ? own.ends_at : input.endsAt;
  if (endsAt !== null && Date.parse(endsAt) <= Date.parse(startsAt))
    throw validationError('The end must be after the start.', 'endsAt');
  const row = await toRow(storeId, input);
  const data = await limited(async () => {
    const { data: saved } = await supabaseAdmin
      .from('announcements')
      .update(row)
      .eq('id', own.id)
      .select('*')
      .single()
      .setHeader('x-actor', JSON.stringify(ctx.actor))
      .setHeader('x-request-id', ctx.requestId)
      .throwOnError();
    return saved;
  });
  afterWrite(storeId);
  return toAnnouncementDto(data);
}

/** Takes a slide down for good (soft: the audit keeps it). A repeat is a no-op; another store's is 404. */
export async function deleteAnnouncement(
  storeId: Scope,
  id: string,
  ctx: RequestContext,
): Promise<void> {
  const own = await findOwn(storeId, id);
  if (!own) throw notFound('Slide not found.');
  if (own.deleted_at) return;
  await supabaseAdmin
    .from('announcements')
    .update({ deleted_at: new Date().toISOString() })
    .eq('id', own.id)
    .setHeader('x-actor', JSON.stringify(ctx.actor))
    .setHeader('x-request-id', ctx.requestId)
    .throwOnError();
  afterWrite(storeId);
}
