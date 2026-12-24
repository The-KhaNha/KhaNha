import { AUDIT_PAGE, type AuditQuery } from '../schemas/admin.schema';
import type { Tables } from '../types/database';
import { supabaseAdmin } from '../utils/supabase';

interface AuditPage {
  rows: Tables<'audit_log'>[];
  nextCursor: number | null;
}

/**
 * One page of the audit log, newest first, keyset-paged on the id (`before` = the last id of the previous page), so a
 * row written mid-walk never shifts a page. Always fresh: never read through `cached()`. `storeId` narrows to one
 * store's rows; the store route passes it from `req.store`, never from the query, and the admin route omits it.
 */
export async function listAudit(query: AuditQuery, storeId?: string): Promise<AuditPage> {
  const limit = query.limit ?? AUDIT_PAGE.default;
  let select = supabaseAdmin
    .from('audit_log')
    .select(
      'id, occurred_at, actor_type, actor_id, actor_role, store_id, action, entity_type, entity_id, changes, reason, request_id',
    );
  if (storeId) select = select.eq('store_id', storeId);
  if (query.entityType) select = select.eq('entity_type', query.entityType);
  if (query.entityId) select = select.eq('entity_id', query.entityId);
  if (query.actorId) select = select.eq('actor_id', query.actorId);
  if (query.from) select = select.gte('occurred_at', query.from);
  if (query.to) select = select.lt('occurred_at', query.to);
  if (query.before) select = select.lt('id', query.before);

  // One row past the page tells whether another page exists, so the last page says so without an empty extra read.
  const { data } = await select
    .order('id', { ascending: false })
    .limit(limit + 1)
    .throwOnError();
  const rows = data.slice(0, limit);
  return { rows, nextCursor: data.length > limit ? (rows.at(-1)?.id ?? null) : null };
}

/**
 * The names of a page's actors, by profile id. A second read, not an embed: audit_log.actor_id has no foreign key (a
 * deleted profile keeps its rows), so PostgREST cannot join it. One query per page, none for a page with no person.
 */
export async function actorNames(ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => id !== null))];
  if (unique.length === 0) return new Map();
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('id, name')
    .in('id', unique)
    .throwOnError();
  return new Map(data.map((profile) => [profile.id, profile.name]));
}
