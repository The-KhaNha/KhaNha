-- An owner deletes a branch, and archives a chain once every branch is gone; an admin archives a chain with no owner
-- (handoff/p5-paid-path/delete-branch-spec.md). "Delete" is an archive: ARCHIVED is final, and the orders, the ledger
-- and the audit trail stay. Neither is allowed while a branch has an open order or a refund still going through, and
-- neither moves money.

-- Why the chain was archived, as stores.status_reason says why a store was (shown in the admin console only).
alter table public.brands
  add column status_reason text constraint brands_status_reason_length check (char_length(status_reason) between 1 and 200);

-- The one open-orders check every archive asks (ORDERS_OPEN): orders not yet finished (a checkout still waiting on its
-- payment counts, since that payment may still land) and orders with a refund not yet processed. Counted per order,
-- so an order that is both counts once. orders_store_id_status_created_at_idx and refunds_order_id_idx serve it.
create function public.store_open_orders(p_store_id uuid)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::integer
    from public.orders o
   where o.store_id = p_store_id
     and (
       o.status in ('PENDING_PAYMENT', 'AWAITING_ACCEPTANCE', 'PLACED', 'PREPARING', 'READY')
       or exists (select 1 from public.refunds r where r.order_id = o.id and r.state <> 'PROCESSED')
     );
$$;

revoke execute on function public.store_open_orders(uuid) from public, anon, authenticated;
grant execute on function public.store_open_orders(uuid) to service_role;

-- set_store_status with a reason (20261226145000_store_suspension.sql), as there, with what archiving now also does:
-- it is refused while store_open_orders counts any (ORDERS_OPEN, the count in the detail), counted under the row lock,
-- so a checkout racing it loses (create_checkout takes this row FOR SHARE and refuses a store that is not ACTIVE); and
-- it ends the team: pending invites are revoked and memberships go (store_invites_audit and store_memberships_audit
-- record both under the actor), so the store leaves its people's board and Manage. The admin's archive and the owner's
-- ("Delete branch", whose reason the API writes) both come here. A repeat still changes nothing and checks nothing.
create or replace function public.set_store_status(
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
  v_open integer;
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
  if p_status = 'ARCHIVED' then
    v_open := public.store_open_orders(p_store_id);
    if v_open > 0 then
      raise exception using message = 'ORDERS_OPEN', detail = jsonb_build_object('count', v_open)::text;
    end if;
  end if;

  perform set_config('app.status_reason', v_reason, true);
  update public.stores
     set status = p_status,
         status_reason = v_reason,
         status_changed_at = now(),
         status_changed_by = case when p_actor ->> 'type' = 'USER' then (p_actor ->> 'id')::uuid end
   where id = p_store_id;

  if p_status = 'ARCHIVED' then
    update public.store_invites
       set revoked_at = now()
     where store_id = p_store_id and accepted_at is null and revoked_at is null;
    delete from public.store_memberships where store_id = p_store_id;
  end if;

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

-- Archives a chain, under its row lock: its template store too (so nothing can be copied from it), and its pending
-- owner invite dies. p_owner_id is who must own it: the owner's id ("Delete chain"; another owner's chain is NOT_FOUND),
-- or left out (null) by an admin, who may archive only a chain with no owner (BRAND_HAS_OWNER otherwise). Refused while any
-- branch is not ARCHIVED (BRANCHES_OPEN, the count in the detail): each branch is archived on its own first, with its
-- open-orders check, and an archived branch never comes back. A chain already archived changes nothing, emits nothing
-- and returns false. Emits brand.archived; brands_audit and stores_audit leave the rows, the reason with the
-- template's.
create function public.archive_brand(
  p_brand_id uuid,
  p_reason text,
  p_owner_id uuid default null,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_brand record;
  v_reason text := btrim(p_reason);
  v_open integer;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);
  if v_reason is null or char_length(v_reason) not between 1 and 200 then
    raise exception using message = 'VALIDATION_ERROR';
  end if;

  select status, owner_id into v_brand from public.brands where id = p_brand_id for update;
  if not found or (p_owner_id is not null and v_brand.owner_id is distinct from p_owner_id) then
    raise exception using message = 'NOT_FOUND';
  end if;
  if p_owner_id is null and v_brand.owner_id is not null then
    raise exception using message = 'BRAND_HAS_OWNER';
  end if;
  if v_brand.status = 'ARCHIVED' then
    return false;
  end if;
  -- A branch opened meanwhile waits on this lock (stores_refuse_archived_brand below), so the count is final.
  select count(*) into v_open
    from public.stores
   where brand_id = p_brand_id and not is_template and status <> 'ARCHIVED';
  if v_open > 0 then
    raise exception using message = 'BRANCHES_OPEN', detail = jsonb_build_object('count', v_open)::text;
  end if;

  perform set_config('app.status_reason', v_reason, true);
  update public.stores
     set status = 'ARCHIVED',
         status_reason = v_reason,
         status_changed_at = now(),
         status_changed_by = case when p_actor ->> 'type' = 'USER' then (p_actor ->> 'id')::uuid end
   where brand_id = p_brand_id and is_template and status <> 'ARCHIVED';
  update public.brands set status = 'ARCHIVED', status_reason = v_reason where id = p_brand_id;
  update public.brand_invites
     set revoked_at = now()
   where brand_id = p_brand_id and accepted_at is null and revoked_at is null;

  perform public.emit_event(
    'brand.archived', 'brand', p_brand_id, null,
    jsonb_build_object('from', v_brand.status, 'to', 'ARCHIVED'), p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function public.archive_brand(uuid, text, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.archive_brand(uuid, text, uuid, jsonb, text) to service_role;

-- No branch opens in an archived chain. FOR SHARE waits for an archive in flight and then reads its outcome; a branch
-- that got in first holds its foreign key's lock on the brand, so archive_brand waits for it and counts it instead.
create function public.stores_refuse_archived_brand()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.brands where id = new.brand_id and status = 'ARCHIVED' for share;
  if found then
    raise exception using message = 'NOT_FOUND';
  end if;
  return new;
end;
$$;

revoke execute on function public.stores_refuse_archived_brand() from public, anon, authenticated;

create trigger stores_refuse_archived_brand
  before insert on public.stores
  for each row execute function public.stores_refuse_archived_brand();
