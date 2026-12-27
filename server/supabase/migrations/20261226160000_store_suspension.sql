-- P7 PR 19 (P7.4): an admin suspends, restores or archives a store, with a reason, and opens a read-only, audited view
-- of it (D8). A suspended store leaves every public read and takes no new checkout (create_checkout already refuses a
-- store that is not ACTIVE); its people keep their board, so orders already paid finish (D11).

-- Why and when an operator last moved the store, and who. The reason is the admin's note, shown in the console only.
alter table public.stores
  add column status_reason text constraint stores_status_reason_length check (char_length(status_reason) between 1 and 200),
  add column status_changed_at timestamptz,
  add column status_changed_by uuid references public.profiles (id) on delete set null;

-- stores_audit already watches status; it now records the reason with it. The trigger as in
-- 20261223090000_store_photo_audited.sql, with status_reason.
drop trigger stores_audit on public.stores;
create trigger stores_audit
  after update of name, slug, status, is_open, area, address_line, contact_phone, timezone, accepting_orders,
    paused_until, pause_reason, tagline, description, image_url, status_reason on public.stores
  for each row execute function public.audit_row_change(
    'store.changed', 'name', 'slug', 'status', 'is_open', 'area', 'address_line', 'contact_phone', 'timezone',
    'accepting_orders', 'paused_until', 'pause_reason', 'tagline', 'description', 'image_url', 'status_reason'
  );

-- audit_row_change() keeps only the columns that changed, so a move whose reason repeats the last one would leave a row
-- without it. The operator's set_store_status() sets app.status_reason for its transaction, and this adds it to that
-- move's row, as [reason, reason]. An owner's publish or unpublish never sets it, so no old reason is copied onto one.
create function public.audit_store_status_reason()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_reason text := nullif(current_setting('app.status_reason', true), '');
begin
  if v_reason is not null and not new.changes ? 'status_reason' then
    new.changes := new.changes || jsonb_build_object('status_reason', jsonb_build_array(v_reason, v_reason));
  end if;
  return new;
end;
$$;

revoke execute on function public.audit_store_status_reason() from public, anon, authenticated;

create trigger audit_log_store_status_reason
  before insert on public.audit_log
  for each row when (new.action = 'store.changed' and new.changes ? 'status')
  execute function public.audit_store_status_reason();

-- An operator's status change, under the store's row lock: ACTIVE -> SUSPENDED (store.suspended), SUSPENDED -> ACTIVE
-- (store.restored), and ACTIVE, SUSPENDED or DRAFT -> ARCHIVED (store.archived), which is final. Every move needs a
-- reason (1-200 characters). A store already in p_status changes nothing, emits nothing and returns false; any other
-- move is INVALID_STATUS_TRANSITION; a template or an unknown store is NOT_FOUND. The event names the move, never the
-- reason. stores_changed also emits store.changed for the update, and stores_audit leaves its audit row.
--
-- An overload of the owner's set_store_status(uuid, store_status, jsonb, text) (publish and unpublish, which refuses a
-- suspended or archived store): this one takes a reason, so a named call reaches exactly one of them.
create function public.set_store_status(
  p_store_id uuid,
  p_status public.store_status,
  p_reason text,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_store record;
  v_reason text := btrim(p_reason);
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);
  if v_reason is null or char_length(v_reason) not between 1 and 200 then
    raise exception using message = 'VALIDATION_ERROR';
  end if;

  select status, is_template into v_store from public.stores where id = p_store_id for update;
  if not found or v_store.is_template then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_store.status = p_status then
    return false;
  end if;
  if not (
    (v_store.status = 'ACTIVE' and p_status = 'SUSPENDED')
    or (v_store.status = 'SUSPENDED' and p_status = 'ACTIVE')
    or (v_store.status in ('ACTIVE', 'SUSPENDED', 'DRAFT') and p_status = 'ARCHIVED')
  ) then
    raise exception using message = 'INVALID_STATUS_TRANSITION';
  end if;

  perform set_config('app.status_reason', v_reason, true);
  update public.stores
     set status = p_status,
         status_reason = v_reason,
         status_changed_at = now(),
         status_changed_by = case when p_actor ->> 'type' = 'USER' then (p_actor ->> 'id')::uuid end
   where id = p_store_id;

  perform public.emit_event(
    case p_status
      when 'SUSPENDED' then 'store.suspended'
      when 'ACTIVE' then 'store.restored'
      else 'store.archived'
    end,
    'store', p_store_id, p_store_id,
    jsonb_build_object('from', v_store.status, 'to', p_status), p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function public.set_store_status(uuid, public.store_status, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.set_store_status(uuid, public.store_status, text, jsonb, text) to service_role;

-- One open of an admin's support view (D8): an audit row naming the admin and the store, written as the owner (the API
-- may only read audit_log), like reveal_customer_phone. The API calls it before it reads the view, so no view is served
-- without its row. A template or an unknown store is NOT_FOUND.
create function public.record_store_view(
  p_store_id uuid,
  p_actor jsonb,
  p_request_id text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.stores where id = p_store_id and not is_template) then
    raise exception using message = 'NOT_FOUND';
  end if;
  insert into public.audit_log (
    actor_type, actor_id, actor_role, store_id, action, entity_type, entity_id, changes, request_id
  )
  values (
    coalesce(p_actor ->> 'type', 'SYSTEM')::public.actor_type,
    (p_actor ->> 'id')::uuid,
    p_actor ->> 'role',
    p_store_id,
    'admin.store_view',
    'store',
    p_store_id::text,
    null,
    p_request_id
  );
end;
$$;

revoke execute on function public.record_store_view(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.record_store_view(uuid, jsonb, text) to service_role;
