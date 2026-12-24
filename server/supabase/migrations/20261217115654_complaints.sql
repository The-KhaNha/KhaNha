-- Complaints (P7-B.7, P7-B PR 07): a customer reports a problem with a collected order and the store decides it, or
-- writes to the grievance officer (an admin) about anything else. Acknowledged the moment it is written; the store has
-- 48 hours, then it is an admin's; every one closes within 30 days, and admins are warned at 25 (the Consumer
-- Protection (E-Commerce) Rules, 2020, rules 4(4) and 4(5)). The functions below are its only writers.

alter table public.site_settings
  add column complaint_window_hours integer not null default 24 check (complaint_window_hours between 1 and 168),
  add column complaint_review_limit integer not null default 2 check (complaint_review_limit between 0 and 20);

create table public.complaints (
  id uuid primary key default gen_random_uuid(),
  -- Null for a complaint about no single order.
  order_id uuid references public.orders (id) on delete set null,
  user_id uuid not null references public.profiles (id),
  -- The store that decides it, or did until it was escalated. Null when it went straight to an admin, and then no store
  -- ever sees it: for REVIEW_LIMIT, seeing it would tell one store of the customer's complaints at others.
  store_id uuid references public.stores (id),
  kind text not null check (kind in ('WRONG_ITEM', 'MISSING_ITEM', 'QUALITY', 'LATE', 'REFUND', 'OTHER')),
  body text not null check (char_length(body) between 1 and 1000),
  -- OPEN: the store's to decide. ESCALATED: an admin's, for escalation_reason.
  status text not null check (status in ('OPEN', 'ESCALATED', 'RESOLVED')),
  escalation_reason text check (
    escalation_reason in ('GRIEVANCE_OFFICER', 'REVIEW_LIMIT', 'REFUND_ASKED', 'STORE_TIMEOUT')
  ),
  -- What the store told the admin when it asked for a refund. Never shown to the customer.
  store_note text check (char_length(store_note) <= 500),
  -- PUT_RIGHT upholds the complaint and counts towards complaint_review_limit.
  resolution text check (resolution in ('PUT_RIGHT', 'DECLINED')),
  -- Shown to the customer.
  resolution_note text check (char_length(resolution_note) <= 500),
  decided_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz not null default now(),
  escalated_at timestamptz,
  -- When admins were warned that it nears 30 days; set once, so the sweep warns once.
  overdue_at timestamptz,
  resolved_at timestamptz,
  check ((status = 'RESOLVED') = (resolved_at is not null)),
  check ((resolution is null) = (resolved_at is null)),
  check (status <> 'OPEN' or store_id is not null),
  check (status <> 'ESCALATED' or (escalation_reason is not null and escalated_at is not null))
);

-- An order is reported to its store once; after that decision, or past the window, the grievance officer takes it, one
-- open complaint at a time.
create unique index complaints_store_order_key on public.complaints (order_id) where store_id is not null;
create unique index complaints_officer_order_key on public.complaints (order_id)
  where store_id is null and status <> 'RESOLVED';
-- The order's deletion setting order_id to null: neither partial index above serves it.
create index complaints_order_idx on public.complaints (order_id);
-- A customer's own list, and their upheld complaints in 30 days.
create index complaints_user_idx on public.complaints (user_id, created_at desc);
create index complaints_store_idx on public.complaints (store_id, status, created_at);
-- The admin's list and both sweeps.
create index complaints_unresolved_idx on public.complaints (created_at) where status <> 'RESOLVED';
create index complaints_decided_by_idx on public.complaints (decided_by);

alter table public.complaints enable row level security;
revoke all on table public.complaints from public, anon, authenticated;
grant select, insert, update, delete on table public.complaints to service_role;

-- Never the customer's words or a note: a store's managers read its audit rows.
create trigger complaints_audit
  after insert or update on public.complaints
  for each row execute function public.audit_row_change(
    'complaint.changed', 'status', 'resolution', 'decided_by', 'overdue_at'
  );

-- Opens a complaint and returns its id. `p_to_store`: reported from the order page, so the store decides it; that needs
-- an order collected within complaint_window_hours. Otherwise it goes to the grievance officer, the order optional.
-- Someone else's order, or one that was never placed, is NOT_FOUND.
-- `p_max_open`: the most unresolved complaints one customer may have straight with an admin.
create function public.open_complaint(
  p_user_id uuid,
  p_to_store boolean,
  p_kind text,
  p_body text,
  p_order_id uuid default null,
  p_max_open integer default 5,
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_order public.orders;
  v_settings public.site_settings;
  v_upheld integer;
  v_reason text;
  v_complaint public.complaints;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  if p_order_id is not null then
    select * into v_order
      from public.orders
     where id = p_order_id and user_id = p_user_id and status not in ('PENDING_PAYMENT', 'ABANDONED');
  end if;
  if v_order.id is null and (p_to_store or p_order_id is not null) then
    raise exception using message = 'NOT_FOUND';
  end if;

  if p_to_store then
    select * into v_settings from public.site_settings;
    -- Null (not collected, or collected before the hand-over time was kept) is outside the window too.
    if v_order.status <> 'COLLECTED'
       or coalesce(v_order.pickup_verified_at + make_interval(hours => v_settings.complaint_window_hours) <= p_now, true)
    then
      raise exception using message = 'COMPLAINT_WINDOW_CLOSED';
    end if;
    -- Once per order, also when the first one went to an admin for REVIEW_LIMIT. Two sent together meet the unique indexes.
    if exists (select 1 from public.complaints
                where order_id = p_order_id and (store_id is not null or escalation_reason = 'REVIEW_LIMIT')) then
      raise exception using message = 'COMPLAINT_EXISTS';
    end if;
    select count(*) into v_upheld
      from public.complaints
     where user_id = p_user_id and resolution = 'PUT_RIGHT' and resolved_at > p_now - interval '30 days';
    if v_upheld > v_settings.complaint_review_limit then
      v_reason := 'REVIEW_LIMIT';
    end if;
  else
    v_reason := 'GRIEVANCE_OFFICER';
  end if;

  if v_reason is not null then
    -- One account's complaints must not push everyone else's off the admin's list. Locked, so requests sent together are
    -- counted one after the other.
    perform pg_advisory_xact_lock(hashtextextended('complaint:' || p_user_id::text, 0));
    if (select count(*) from public.complaints
         where user_id = p_user_id and store_id is null and status <> 'RESOLVED') >= p_max_open then
      raise exception using message = 'COMPLAINT_LIMIT';
    end if;
  end if;

  insert into public.complaints (
    order_id, user_id, store_id, kind, body, status, escalation_reason, created_at, acknowledged_at, escalated_at
  )
  values (
    p_order_id, p_user_id, case when v_reason is null then v_order.store_id end, p_kind, p_body,
    case when v_reason is null then 'OPEN' else 'ESCALATED' end, v_reason, p_now, p_now,
    case when v_reason is not null then p_now end
  )
  on conflict do nothing
  returning * into v_complaint;
  if v_complaint.id is null then
    raise exception using message = 'COMPLAINT_EXISTS';
  end if;

  perform public.emit_event(
    'complaint.opened', 'complaint', v_complaint.id, v_complaint.store_id,
    jsonb_build_object('orderId', p_order_id, 'status', v_complaint.status), p_actor, p_request_id
  );
  return v_complaint.id;
end;
$$;

-- A store's or an admin's answer. `p_store_id` is the store deciding its own OPEN complaint, null for an admin closing an
-- ESCALATED one. REFUND_ASKED (a store only) hands it to an admin. A repeat of the answer it already has returns false
-- and changes nothing; any other answer to a complaint that is not theirs to decide any more is refused, a store's after
-- its 48 hours included, however late the sweep is.
create function public.answer_complaint(
  p_complaint_id uuid,
  p_decision text,
  p_store_id uuid default null,
  p_note text default null,
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_complaint public.complaints;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select * into v_complaint
    from public.complaints
   where id = p_complaint_id and (p_store_id is null or store_id = p_store_id)
     for update;
  -- An admin sees a complaint only once it is escalated, so one still with its store is not found.
  if not found or (p_store_id is null and v_complaint.escalated_at is null) then
    raise exception using message = 'NOT_FOUND';
  end if;

  -- A store repeats only its own answer: one given after it was escalated was the admin's.
  if (v_complaint.resolution = p_decision and (p_store_id is null or v_complaint.escalated_at is null))
     or (p_decision = 'REFUND_ASKED' and v_complaint.escalation_reason = 'REFUND_ASKED') then
    return false;
  end if;
  if v_complaint.status <> (case when p_store_id is null then 'ESCALATED' else 'OPEN' end)
     or (p_store_id is not null and v_complaint.created_at <= p_now - interval '48 hours') then
    raise exception using message = 'INVALID_STATUS_TRANSITION';
  end if;

  if p_decision = 'REFUND_ASKED' then
    update public.complaints
       set status = 'ESCALATED', escalation_reason = 'REFUND_ASKED', escalated_at = p_now, store_note = p_note
     where id = p_complaint_id;
  else
    update public.complaints
       set status = 'RESOLVED', resolution = p_decision, resolution_note = p_note, resolved_at = p_now,
           decided_by = (p_actor ->> 'id')::uuid
     where id = p_complaint_id;
  end if;

  perform public.emit_event(
    case
      when p_decision = 'REFUND_ASKED' then 'complaint.escalated'
      when p_store_id is null then 'complaint.resolved'
      else 'complaint.decided'
    end,
    'complaint', p_complaint_id, v_complaint.store_id,
    jsonb_build_object('orderId', v_complaint.order_id, 'decision', p_decision), p_actor, p_request_id
  );
  return true;
end;
$$;

-- The sweep: a store's complaint open 48 hours becomes an admin's, and one still unresolved at 25 days warns the
-- admins once. Returns how many rows it changed.
create function public.escalate_complaints(p_now timestamptz default now(), p_limit integer default 200)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_row record;
  v_count integer := 0;
begin
  perform set_config('app.actor', '{"type": "SCHEDULER"}', true);

  for v_row in
    select id, order_id, store_id
      from public.complaints
     where status = 'OPEN' and created_at <= p_now - interval '48 hours'
     order by created_at
     limit p_limit
       for update skip locked
  loop
    update public.complaints
       set status = 'ESCALATED', escalation_reason = 'STORE_TIMEOUT', escalated_at = p_now
     where id = v_row.id;
    perform public.emit_event(
      'complaint.escalated', 'complaint', v_row.id, v_row.store_id,
      jsonb_build_object('orderId', v_row.order_id), '{"type": "SCHEDULER"}'::jsonb, null
    );
    v_count := v_count + 1;
  end loop;

  for v_row in
    select id, order_id, store_id
      from public.complaints
     where status <> 'RESOLVED' and overdue_at is null and created_at <= p_now - interval '25 days'
     order by created_at
     limit p_limit
       for update skip locked
  loop
    update public.complaints set overdue_at = p_now where id = v_row.id;
    perform public.emit_event(
      'complaint.overdue', 'complaint', v_row.id, v_row.store_id,
      jsonb_build_object('orderId', v_row.order_id), '{"type": "SCHEDULER"}'::jsonb, null
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke execute on function
  public.open_complaint(uuid, boolean, text, text, uuid, integer, jsonb, text, timestamptz),
  public.answer_complaint(uuid, text, uuid, text, jsonb, text, timestamptz),
  public.escalate_complaints(timestamptz, integer)
from public, anon, authenticated;
grant execute on function
  public.open_complaint(uuid, boolean, text, text, uuid, integer, jsonb, text, timestamptz),
  public.answer_complaint(uuid, text, uuid, text, jsonb, text, timestamptz),
  public.escalate_complaints(timestamptz, integer)
to service_role;

-- A job of its own, not a line in run_order_deadlines: that one holds the menu's stock locks until it commits, and a
-- failure here must never keep expired holds from giving their stock back. 48 hours needs no minute's precision.
select cron.schedule('escalate-complaints', '*/10 * * * *', $$select public.escalate_complaints()$$);

insert into public.event_subscriptions (event_type, queue_name) values ('complaint.*', 'q_notifications');

-- From the body in 20261201115901_payments.sql; new: complaints are wiped with the orders they are about (truncate
-- refuses otherwise).
create or replace function public.reset_demo_orders()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.database_environment) then
    raise exception using message = 'DEMO_RESET_REFUSED',
      hint = 'This database is not marked local or staging (public.database_environment), so it is treated as production.';
  end if;
  -- The only way past the ledger's truncate guards: as their owner, inside this one transaction.
  alter table public.ledger_entries disable trigger ledger_entries_no_truncate;
  alter table public.ledger_transactions disable trigger ledger_transactions_no_truncate;
  truncate public.ledger_entries, public.ledger_transactions, public.ledger_accounts, public.complaints,
    public.payments, public.order_item_modifiers, public.order_items, public.orders restart identity;
  insert into public.ledger_accounts (type)
  select t from unnest(enum_range(null::public.ledger_account_type)) as t where t <> 'VENDOR_PAYABLE';
  alter table public.ledger_entries enable trigger ledger_entries_no_truncate;
  alter table public.ledger_transactions enable trigger ledger_transactions_no_truncate;
end;
$$;
