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

-- No branch opens in an archived chain: the brand row is read FOR SHARE, so this and archive_brand's FOR UPDATE take
-- turns, and whichever comes second sees the other's outcome.
create function public.stores_refuse_archived_brand()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Locked whatever its status (a status filter would lock nothing on a live brand): an archive in flight finishes
  -- first and this reads ARCHIVED; an archive after this waits for the insert and counts the new branch.
  if (select status from public.brands where id = new.brand_id for share) = 'ARCHIVED' then
    raise exception using message = 'NOT_FOUND';
  end if;
  return new;
end;
$$;

revoke execute on function public.stores_refuse_archived_brand() from public, anon, authenticated;

create trigger stores_refuse_archived_brand
  before insert on public.stores
  for each row execute function public.stores_refuse_archived_brand();

-- A template is DRAFT while its chain lives and ARCHIVED with it (archive_brand); never live.
alter table public.stores drop constraint stores_template_is_draft;
alter table public.stores
  add constraint stores_template_is_draft check (not is_template or status in ('DRAFT', 'ARCHIVED'));

-- A late payment for an archived store's abandoned checkout is refunded, not placed: as in
-- 20261225100000_preorder_cancel.sql, with the store's status read and STORE_CLOSED_AFTER_PAYMENT as the reason.
create or replace function public.confirm_payment(
  p_order_id uuid,
  p_provider text,
  p_gateway_order_id text,
  p_amount_paise bigint,
  p_method text,
  p_paid_at timestamptz,
  p_acceptance_enabled boolean,
  p_promised_minutes integer default null,
  p_actor jsonb default null,
  p_request_id text default null
)
returns public.order_status
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order record;
  v_payment record;
  v_store record;
  v_line record;
  v_run record;
  v_restocked boolean := true;
  -- The pre-order lost its place in its run (closed, skipped or full) while it was not paid for.
  v_place_gone boolean := false;
  -- The store was deleted (archived) while the order sat abandoned: it fulfils nothing.
  v_store_closed boolean := false;
  v_next public.order_status;
  v_promise timestamptz;
  v_business_date date;
  v_token text;
  -- The pre-order's run has had its reminder sweep.
  v_reminded boolean := false;
  v_run_id uuid;
  v_run_skipped boolean;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- A pre-order's run before the order (cancel_order's order): skipping or moving a run locks it, then its orders. For
  -- update, so the later reads of the run in this transaction never need to raise a share lock (two would deadlock).
  select window_run_id into v_run_id from public.orders where id = p_order_id;
  if v_run_id is not null then
    select skipped into v_run_skipped from public.order_window_runs where id = v_run_id for update;
  end if;

  select id, status, order_number, total_paise, store_id, window_run_id, pickup_from, pickup_until into v_order
    from public.orders where id = p_order_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  select id, state into v_payment
    from public.payments
   where order_id = p_order_id and provider = p_provider and gateway_order_id = p_gateway_order_id
     for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;

  if v_payment.state in ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') then
    return v_order.status;
  end if;
  if p_amount_paise is distinct from v_order.total_paise then
    raise exception using
      message = 'PAYMENT_AMOUNT_MISMATCH',
      detail = jsonb_build_object('orderId', p_order_id, 'paidPaise', p_amount_paise, 'totalPaise', v_order.total_paise)::text;
  end if;
  if v_order.status not in ('PENDING_PAYMENT', 'ABANDONED') then
    raise exception using
      message = 'INVALID_STATUS_TRANSITION',
      detail = jsonb_build_object('orderNumber', v_order.order_number, 'status', v_order.status)::text;
  end if;

  select status, commission_bps, acceptance_mode, acceptance_timeout_seconds, sla_buffer_minutes, prep_time_max_minutes,
         timezone
    into v_store from public.stores where id = v_order.store_id for share;
  -- FOR SHARE against archiving's FOR UPDATE: if the archive won, this reads ARCHIVED; if this won, the archive then
  -- counts the placed order and refuses. Archiving refuses while an order is unpaid-but-pending, so only an abandoned
  -- checkout can be paid late here: it is refunded like a lost place, and takes no stock back.
  if v_store.status = 'ARCHIVED' then
    v_store_closed := true;
    v_place_gone := true;
  end if;

  if v_order.status = 'ABANDONED' and v_order.window_run_id is not null then
    -- Its place in the run was given up with its hold: it may take one again only while the run still takes orders.
    -- The run's lock, as a checkout for it takes it, so the count is not read by both at once.
    select r.skipped, r.cutoff_at, w.max_orders, w.deleted_at into v_run
      from public.order_window_runs r
      join public.order_windows w on w.id = r.window_id
     where r.id = v_order.window_run_id
       for update of r;
    -- clock_timestamp(): a payment that waited on the run's lock while the close sweep counted it began before the
    -- cutoff (cancel_order's reason).
    if v_run.skipped or v_run.deleted_at is not null or clock_timestamp() >= v_run.cutoff_at
       or (v_run.max_orders is not null and (
         select count(*) from public.orders
          where window_run_id = v_order.window_run_id and id <> p_order_id
            and status not in ('ABANDONED', 'CANCELLED', 'REJECTED')
       ) >= v_run.max_orders)
       -- Each item's max_qty too: others may have taken its last portions while this one held none.
       or exists (
         select 1
           from public.order_items mine
           join public.order_window_runs r on r.id = v_order.window_run_id
           join public.order_window_items i on i.window_id = r.window_id and i.menu_item_id = mine.menu_item_id
          where mine.order_id = p_order_id and i.max_qty is not null
          group by mine.menu_item_id, i.max_qty
         having sum(mine.quantity) + coalesce((
           select sum(oi.quantity)
             from public.order_items oi
             join public.orders o on o.id = oi.order_id
            where o.window_run_id = v_order.window_run_id and o.id <> p_order_id
              and oi.menu_item_id = mine.menu_item_id
              and o.status not in ('ABANDONED', 'CANCELLED', 'REJECTED')
         ), 0) > i.max_qty
       ) then
      v_place_gone := true;
    end if;
  end if;

  -- Skipped while it was being paid: its orders were cancelled and refunded, and this one joins them. It still holds
  -- its stock (an abandoned one gave it back with its hold).
  if v_order.status = 'PENDING_PAYMENT' and v_order.window_run_id is not null and v_run_skipped then
    v_place_gone := true;
    perform public.return_order_stock(p_order_id);
  end if;

  if v_order.status = 'ABANDONED' and not v_place_gone then
    begin
      perform 1
        from public.menu_items
       where id in (select menu_item_id from public.order_items where order_id = p_order_id)
       order by id
         for no key update;
      for v_line in
        select oi.id, oi.menu_item_id, oi.quantity, m.stock_quantity
          from public.order_items oi
          join public.menu_items m on m.id = oi.menu_item_id
         where oi.order_id = p_order_id
         order by oi.menu_item_id, oi.line_number
      loop
        continue when v_line.stock_quantity is null;
        update public.menu_items
           set stock_quantity = stock_quantity - v_line.quantity
         where id = v_line.menu_item_id and stock_quantity >= v_line.quantity;
        if not found then
          raise exception using message = 'LATE_STOCK_GONE';
        end if;
        update public.order_items set reserved_quantity = v_line.quantity where id = v_line.id;
      end loop;
    exception
      when raise_exception then
        if sqlerrm <> 'LATE_STOCK_GONE' then
          raise;
        end if;
        v_restocked := false;
    end;
  end if;

  update public.payments
     set state = 'PAID', paid_at = coalesce(p_paid_at, now()), method = left(p_method, 40)
   where id = v_payment.id;
  perform public.post_journal(
    'PAYMENT_CONFIRMED', p_order_id,
    jsonb_build_array(
      jsonb_build_object('account', 'GATEWAY_CLEARING', 'direction', 'DEBIT', 'amountPaise', v_order.total_paise),
      jsonb_build_object('account', 'CUSTOMER_FUNDS', 'direction', 'CREDIT', 'amountPaise', v_order.total_paise)
    ),
    'PAYMENT_CONFIRMED:' || v_payment.id,
    p_gateway_order_id
  );
  perform public.emit_event(
    'payment.confirmed', 'payment', v_payment.id, v_order.store_id,
    jsonb_build_object('orderId', p_order_id, 'provider', p_provider), p_actor, p_request_id
  );

  if v_place_gone or not v_restocked then
    update public.orders
       set status = 'REJECTED', payment_status = 'PAID', paid_at = coalesce(p_paid_at, now()), hold_expires_at = null
     where id = p_order_id;
    perform public.request_refund(p_order_id, v_order.total_paise, 'LATE_PAYMENT', p_actor, p_request_id);
    perform public.emit_event(
      'order.rejected', 'order', p_order_id, v_order.store_id,
      jsonb_build_object('orderNumber', v_order.order_number, 'from', v_order.status, 'to', 'REJECTED',
                         'reason', case when v_store_closed then 'STORE_CLOSED_AFTER_PAYMENT'
                           when v_place_gone then 'ORDER_WINDOW_CLOSED_AFTER_PAYMENT'
                           else 'STOCK_UNAVAILABLE_AFTER_PAYMENT' end),
      p_actor, p_request_id
    );
    return 'REJECTED';
  end if;

  if v_order.window_run_id is not null then
    v_promise := v_order.pickup_from;
    v_next := 'PLACED';
  else
    v_promise := now() + make_interval(mins => case
      when p_promised_minutes between 1 and 600 then p_promised_minutes
      else v_store.prep_time_max_minutes
    end);
    v_next := case
      when p_acceptance_enabled and (
        v_store.acceptance_mode = 'ALL'
        or (v_store.acceptance_mode = 'LIMITED_ITEMS'
            and exists (select 1 from public.order_items where order_id = p_order_id and reserved_quantity > 0))
      ) then 'AWAITING_ACCEPTANCE'
      else 'PLACED'
    end;
  end if;

  update public.orders
     set status = v_next,
         payment_status = 'PAID',
         paid_at = coalesce(p_paid_at, now()),
         hold_expires_at = null,
         commission_bps = coalesce(v_store.commission_bps, (select default_commission_bps from public.site_settings)),
         estimated_ready_at = v_promise,
         promised_ready_at = v_promise,
         sla_deadline = coalesce(v_order.pickup_until, v_promise + make_interval(mins => v_store.sla_buffer_minutes)),
         acceptance_deadline = case when v_next = 'AWAITING_ACCEPTANCE'
           then now() + make_interval(secs => v_store.acceptance_timeout_seconds) end
   where id = p_order_id;

  -- Last, after the stock locks: the counter row is the one lock every order at this store shares. A pre-order's token
  -- is the pickup day's, so it is called out with that day's orders, not the day it was paid.
  if v_order.window_run_id is not null then
    -- `for share` waits for a reminder sweep under way (it locks the run for update), or makes the sweep skip the run
    -- until this order is visible to it: one of the two reminds it. Before the counter row, so nobody waits holding it.
    select reminded_at is not null and not skipped into v_reminded
      from public.order_window_runs where id = v_order.window_run_id for share;
    v_business_date := public.business_date(v_order.pickup_from, v_store.timezone);
    v_token := public.next_pickup_token(v_order.store_id, v_business_date);
    update public.orders set business_date = v_business_date, pickup_token = v_token where id = p_order_id;
  else
    v_token := public.give_pickup_token(p_order_id, v_order.store_id);
  end if;
  perform public.emit_event(
    case when v_next = 'PLACED' then 'order.placed' else 'order.awaiting_acceptance' end,
    'order', p_order_id, v_order.store_id,
    jsonb_build_object('orderNumber', v_order.order_number, 'pickupToken', v_token),
    p_actor, p_request_id
  );
  if v_reminded and v_order.pickup_until > now() then
    perform public.emit_event(
      'order.pickup_soon', 'order', p_order_id, v_order.store_id,
      jsonb_build_object('orderNumber', v_order.order_number, 'status', v_next, 'windowRunId', v_order.window_run_id),
      p_actor, p_request_id
    );
  end if;
  return v_next;
end;
$$;

-- No invite outlives an archive (#394 review): a new store invite locks its store and refuses an archived one, the
-- order set_store_status takes (store, then its invites).
create function public.store_invites_refuse_archived_store()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select status from public.stores where id = new.store_id for share) = 'ARCHIVED' then
    raise exception using message = 'NOT_FOUND';
  end if;
  return new;
end;
$$;

revoke execute on function public.store_invites_refuse_archived_store() from public, anon, authenticated;

create trigger store_invites_refuse_archived_store
  before insert on public.store_invites
  for each row execute function public.store_invites_refuse_archived_store();

-- As in 20261112093000_accept_store_invite.sql, locking the store first and refusing an archived one.
create or replace function public.accept_store_invite(
  p_token_hash text,
  p_user_id uuid,
  p_email text,
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns public.store_memberships
language plpgsql
set search_path = ''
as $$
declare
  v_invite public.store_invites;
  v_member public.store_memberships;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- The store before the invite, archiving's order (set_store_status locks the store, then revokes its invites): an
  -- archived store takes no member, and an archive in flight finishes first.
  if (select s.status from public.stores s
        where s.id = (select store_id from public.store_invites where token_hash = p_token_hash)
        for share of s) = 'ARCHIVED' then
    raise exception using message = 'NOT_FOUND';
  end if;
  select * into v_invite from public.store_invites where token_hash = p_token_hash for update;
  -- `is distinct from`: a null email (an account with none) must refuse, not slip past the comparison.
  if not found or v_invite.email is distinct from lower(p_email) then
    raise exception using message = 'NOT_FOUND';
  end if;

  if v_invite.accepted_at is not null then
    if v_invite.accepted_by = p_user_id then
      select * into v_member
        from public.store_memberships
       where user_id = p_user_id and store_id = v_invite.store_id;
      if found then
        return v_member;
      end if;
    end if;
    raise exception using message = 'NOT_FOUND';
  end if;

  if v_invite.revoked_at is not null or v_invite.expires_at <= p_now then
    raise exception using message = 'NOT_FOUND';
  end if;

  insert into public.store_memberships (user_id, store_id, role, created_by)
  values (p_user_id, v_invite.store_id, v_invite.role, v_invite.created_by)
  on conflict (user_id, store_id) do nothing
  returning * into v_member;
  if v_member.id is null then
    -- Already a member: the same role consumes the invite; another role would change it, which an invite never does.
    select * into v_member
      from public.store_memberships
     where user_id = p_user_id and store_id = v_invite.store_id;
    -- Not found: the membership was removed between the conflict and this read; the invite stays open for a retry.
    if not found or v_member.role <> v_invite.role then
      raise exception using message = 'NOT_FOUND';
    end if;
  end if;

  update public.store_invites
     set accepted_at = p_now, accepted_by = p_user_id
   where id = v_invite.id;

  -- Ids and the role only: an event never carries personal data.
  perform public.emit_event(
    'store.member_joined', 'store_invite', v_invite.id, v_invite.store_id,
    jsonb_build_object('membershipId', v_member.id, 'role', v_invite.role),
    p_actor, p_request_id
  );
  return v_member;
end;
$$;

-- As in 20261122083701_brand_invites.sql and 20261122090158_accept_brand_invite.sql: an archived chain is never
-- handed an owner, by a new invite or by one already out.
create or replace function public.create_brand_invite(
  p_brand_id uuid,
  p_email text,
  p_token_hash text,
  p_expires_at timestamptz,
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns public.brand_invites
language plpgsql
set search_path = ''
as $$
declare
  v_owner uuid;
  v_invite public.brand_invites;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select owner_id into v_owner from public.brands where id = p_brand_id for update;
  -- An archived chain takes no owner: its records stay, nobody is handed them.
  if not found or (select status from public.brands where id = p_brand_id) = 'ARCHIVED' then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_owner is not null then
    raise exception using message = 'BRAND_HAS_OWNER';
  end if;

  update public.brand_invites set revoked_at = p_now
   where brand_id = p_brand_id and accepted_at is null and revoked_at is null;
  insert into public.brand_invites (brand_id, email, token_hash, expires_at, created_by, created_at)
  values (p_brand_id, p_email, p_token_hash, p_expires_at, (p_actor->>'id')::uuid, p_now)
  returning * into v_invite;

  -- Ids only: an event never carries the email or the token's hash.
  perform public.emit_event(
    'brand.owner_invited', 'brand_invite', v_invite.id, null,
    jsonb_build_object('brandId', p_brand_id), p_actor, p_request_id
  );
  return v_invite;
end;
$$;

create or replace function public.accept_brand_invite(
  p_token_hash text,
  p_user_id uuid,
  p_email text,
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns public.brands
language plpgsql
set search_path = ''
as $$
declare
  v_brand_id uuid;
  v_invite public.brand_invites;
  v_brand public.brands;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- Locks in create_brand_invite's order, the brand row first and then the invite, or an admin re-issuing the link
  -- while the owner accepts it could deadlock.
  select brand_id into v_brand_id from public.brand_invites where token_hash = p_token_hash;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  select * into v_brand from public.brands where id = v_brand_id for update;
  select * into v_invite from public.brand_invites where token_hash = p_token_hash for update;
  -- `is distinct from`: a null email (an account with none) must refuse, not slip past the comparison.
  if not found or v_invite.email is distinct from lower(p_email) then
    raise exception using message = 'NOT_FOUND';
  end if;

  if v_invite.accepted_at is not null then
    if v_invite.accepted_by = p_user_id and v_brand.owner_id = p_user_id then
      return v_brand;
    end if;
    raise exception using message = 'NOT_FOUND';
  end if;

  if v_invite.revoked_at is not null or v_invite.expires_at <= p_now or v_brand.owner_id is not null
     or v_brand.status = 'ARCHIVED'
     or exists (select 1 from public.profiles where id = p_user_id and role = 'ADMIN') then
    raise exception using message = 'NOT_FOUND';
  end if;

  -- brands_audit records the owner change, with the actor from app.actor.
  update public.brands set owner_id = p_user_id where id = v_brand.id returning * into v_brand;
  update public.brand_invites set accepted_at = p_now, accepted_by = p_user_id where id = v_invite.id;

  -- Ids only: an event never carries personal data.
  perform public.emit_event(
    'brand.owner_joined', 'brand_invite', v_invite.id, null,
    jsonb_build_object('brandId', v_brand.id), p_actor, p_request_id
  );
  return v_brand;
end;
$$;
