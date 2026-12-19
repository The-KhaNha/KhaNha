-- Pre-orders (P7-B.5, P7-B PR 09): a store sells chosen items only until a cutoff, cooks them as one batch and hands
-- them over at a set time. A window is the manager's rule ("every Friday, order from Tuesday 09:00 until Friday 17:00,
-- collect 19:30-20:30"); each dated occurrence is a run, so one Friday can be moved or skipped alone. The functions below
-- are the tables' only writers. Placing an order against a run is P7-B PR 11; until then nothing sets
-- orders.window_run_id, and the `order_windows` flag stays off.

alter table public.site_settings
  add column order_window_horizon_weeks integer not null default 4 check (order_window_horizon_weeks between 1 and 12);

-- Minutes from a pickup day's midnight, negative before it: how the checks below order the window's store-local times.
create function public.order_window_minute(p_days_before smallint, p_at time)
returns integer
language sql
immutable
set search_path = ''
as $$
  select -p_days_before * 1440 + (extract(epoch from p_at) / 60)::integer;
$$;

create table public.order_windows (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  -- ISO pickup days, like store_hours; empty for a pre-order that happens once, on once_on.
  repeat_weekdays smallint[] not null default '{}' check (repeat_weekdays <@ '{1,2,3,4,5,6,7}'::smallint[]),
  once_on date,
  opens_days_before smallint not null default 0 check (opens_days_before between 0 and 13),
  -- Store-local, like the hours. Null for a one-off that takes orders from the moment it is saved.
  opens_at time,
  cutoff_days_before smallint not null default 0 check (cutoff_days_before between 0 and 13),
  cutoff_at time not null,
  pickup_from time not null,
  pickup_until time not null,
  max_orders integer check (max_orders between 1 and 10000),
  allow_modifiers boolean not null default false,
  allow_notes boolean not null default false,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  check ((cardinality(repeat_weekdays) = 0) = (once_on is not null)),
  check (opens_at is not null or once_on is not null),
  check (pickup_from < pickup_until),
  check (
    opens_at is null
    or public.order_window_minute(opens_days_before, opens_at) < public.order_window_minute(cutoff_days_before, cutoff_at)
  ),
  check (public.order_window_minute(cutoff_days_before, cutoff_at) <= public.order_window_minute(0::smallint, pickup_from))
);
create index order_windows_store_idx on public.order_windows (store_id) where deleted_at is null;

create table public.order_window_items (
  window_id uuid not null references public.order_windows (id) on delete cascade,
  menu_item_id uuid not null references public.menu_items (id) on delete cascade,
  max_qty integer check (max_qty between 1 and 10000),
  -- The choice cooked when customers may not pick options; empty when they may.
  fixed_modifier_option_ids uuid[] not null default '{}',
  primary key (window_id, menu_item_id)
);
-- An item may be in several live windows at once (the user, 18 December 2026): nothing here makes it unique.
create index order_window_items_item_idx on public.order_window_items (menu_item_id);

create table public.order_window_runs (
  id uuid primary key default gen_random_uuid(),
  window_id uuid not null references public.order_windows (id) on delete cascade,
  -- The window's store, kept on the run so its audit rows reach the store's managers and a store's open runs are one read.
  store_id uuid not null references public.stores (id) on delete cascade,
  -- The schedule's day this run stands for. It stays when a manager moves the pickup to another day, so the daily
  -- job still knows that day's run exists and never makes it again.
  occurrence_on date not null,
  pickup_on date not null,
  opens_at timestamptz not null,
  cutoff_at timestamptz not null,
  pickup_from timestamptz not null,
  pickup_until timestamptz not null,
  skipped boolean not null default false,
  -- Set when a manager moved or skipped this run alone: editing the window leaves it as they made it.
  changed_at timestamptz,
  -- Set by the cutoff job (P7-B PR 13) and the pickup reminder.
  closed_at timestamptz,
  reminded_at timestamptz,
  unique (window_id, occurrence_on),
  unique (window_id, pickup_on),
  check (opens_at < cutoff_at and cutoff_at <= pickup_from and pickup_from < pickup_until)
);
create index order_window_runs_store_idx on public.order_window_runs (store_id, cutoff_at);

-- The run an order was placed for (P7-B PR 11 sets it); a run with orders keeps its times when the window is edited.
alter table public.orders add column window_run_id uuid references public.order_window_runs (id);
create index orders_window_run_idx on public.orders (window_run_id) where window_run_id is not null;

alter table public.order_windows enable row level security;
alter table public.order_window_items enable row level security;
alter table public.order_window_runs enable row level security;
revoke all on table public.order_windows, public.order_window_items, public.order_window_runs
  from public, anon, authenticated;
grant select, insert, update, delete on table public.order_windows, public.order_window_items, public.order_window_runs
  to service_role;

create trigger order_windows_audit
  after insert or update on public.order_windows
  for each row execute function public.audit_row_change(
    'order_window.changed', 'name', 'repeat_weekdays', 'once_on', 'opens_days_before', 'opens_at',
    'cutoff_days_before', 'cutoff_at', 'pickup_from', 'pickup_until', 'max_orders', 'allow_modifiers', 'allow_notes',
    'deleted_at'
  );
-- Updates only: the daily job inserts runs, and a manager's own change is an update.
create trigger order_window_runs_audit
  after update on public.order_window_runs
  for each row execute function public.audit_row_change(
    'order_window_run.changed', 'pickup_on', 'opens_at', 'cutoff_at', 'pickup_from', 'pickup_until', 'skipped'
  );

-- A store-local day and time as an instant: `p_days_before` days before `p_day`, at `p_at`, in `p_tz`.
create function public.order_window_instant(p_day date, p_days_before integer, p_at time, p_tz text)
returns timestamptz
language sql
stable
set search_path = ''
as $$
  select ((p_day - p_days_before) + p_at) at time zone p_tz;
$$;

-- The runs a live window should have from the store's today for order_window_horizon_weeks, those still before their
-- cutoff at `p_now`. A one-off that opens "now" opens at `p_now`.
create function public.order_window_schedule(p_window_id uuid, p_now timestamptz)
returns table (
  pickup_on date, opens_at timestamptz, cutoff_at timestamptz, pickup_from timestamptz, pickup_until timestamptz
)
language sql
stable
set search_path = ''
as $$
  with w as (
    select ow.*, s.timezone as tz, (p_now at time zone s.timezone)::date as today,
           (select order_window_horizon_weeks from public.site_settings) as weeks
      from public.order_windows ow
      join public.stores s on s.id = ow.store_id
     where ow.id = p_window_id and ow.deleted_at is null
  ), days as (
    select w.once_on as day from w where w.once_on is not null
    union all
    select g::date
      from w, generate_series(w.today, w.today + 7 * w.weeks - 1, interval '1 day') as g
     where extract(isodow from g)::smallint = any (w.repeat_weekdays)
  ), runs as (
    select d.day,
           coalesce(public.order_window_instant(d.day, w.opens_days_before, w.opens_at, w.tz), p_now) as opens_at,
           public.order_window_instant(d.day, w.cutoff_days_before, w.cutoff_at, w.tz) as cutoff_at,
           public.order_window_instant(d.day, 0, w.pickup_from, w.tz) as pickup_from,
           public.order_window_instant(d.day, 0, w.pickup_until, w.tz) as pickup_until
      from w, days d
  )
  select day, opens_at, cutoff_at, pickup_from, pickup_until from runs where cutoff_at > p_now;
$$;

-- Keeps every live window's runs filled to the horizon (daily, from pg_cron), or one window's when `p_window_id` is set.
-- A run that exists is left alone, so running it twice adds nothing; so is a day another run was moved to. Returns how
-- many runs it added.
create function public.fill_order_window_runs(p_now timestamptz default now(), p_window_id uuid default null)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  -- Waits for a save or delete of these windows to commit (each writes its window row), so the insert below reads their
  -- committed schedule. The windows alone: a store row held for the whole batch would hold up another store's pause.
  perform 1 from public.order_windows w
   where w.deleted_at is null and (p_window_id is null or w.id = p_window_id)
   order by w.id for share;

  insert into public.order_window_runs (
    window_id, store_id, occurrence_on, pickup_on, opens_at, cutoff_at, pickup_from, pickup_until
  )
  select w.id, w.store_id, r.pickup_on, r.pickup_on, r.opens_at, r.cutoff_at, r.pickup_from, r.pickup_until
    from public.order_windows w
   cross join lateral public.order_window_schedule(w.id, p_now) r
   where w.deleted_at is null and (p_window_id is null or w.id = p_window_id)
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- What the save compares, so saving the same pre-order again changes nothing and leaves no event.
create function public.order_window_snapshot(p_window_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select to_jsonb(w) - 'id' - 'store_id' - 'created_at'
         || jsonb_build_object('items', coalesce((
              select jsonb_agg(to_jsonb(i) - 'window_id' order by i.menu_item_id)
                from public.order_window_items i where i.window_id = w.id), '[]'::jsonb))
    from public.order_windows w
   where w.id = p_window_id;
$$;

-- Creates a pre-order (`p_window_id` null) or replaces one of this store's live pre-orders, with its items, and brings
-- its future runs in line: a run still before its cutoff, with no orders and not changed by hand, takes the new times
-- or goes when its day is no longer a pickup day; missing ones are added. Returns the window's id.
-- `p_window` and `p_items` are the API's validated body (camelCase). Raises NOT_FOUND, ORDER_WINDOW_LIMIT (more than
-- `p_max_windows` live), ITEM_NOT_FOUND (not this store's, or archived), MODIFIER_NOT_FOUND (a fixed choice that is
-- not one of the item's options) and MODIFIER_CHOICE_REQUIRED (options off and a group's fixed choice out of its bounds).
create function public.save_order_window(
  p_store_id uuid,
  p_window_id uuid,
  p_window jsonb,
  p_items jsonb,
  p_max_windows integer default 50,
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns uuid
language plpgsql
-- Writes the items' audit row itself, as set_store_hours does; only service_role may run it (grants below).
security definer
set search_path = ''
as $$
declare
  v_id uuid := p_window_id;
  v_before jsonb;
  v_after jsonb;
  v_weekdays smallint[] := coalesce(
    (select array_agg(d::smallint order by d::smallint) from jsonb_array_elements_text(p_window -> 'repeatWeekdays') d),
    '{}'
  );
  v_allow_modifiers boolean := (p_window ->> 'allowModifiers')::boolean;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- One writer per store at a time: the count below and the runs are decided against what is there. NO KEY UPDATE, not
  -- UPDATE: a run's insert (the nightly fill, holding this store's window) takes a key-share lock on the store for its
  -- foreign key, and UPDATE would block it while this save waits on that window: a deadlock.
  perform 1 from public.stores where id = p_store_id for no key update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;

  if v_id is null then
    if (select count(*) from public.order_windows where store_id = p_store_id and deleted_at is null) >= p_max_windows then
      raise exception using message = 'ORDER_WINDOW_LIMIT';
    end if;
    insert into public.order_windows (
      store_id, name, repeat_weekdays, once_on, opens_days_before, opens_at, cutoff_days_before, cutoff_at,
      pickup_from, pickup_until, max_orders, allow_modifiers, allow_notes
    )
    values (
      p_store_id, p_window ->> 'name', v_weekdays, (p_window ->> 'onceOn')::date,
      (p_window ->> 'opensDaysBefore')::smallint, (p_window ->> 'opensAt')::time,
      (p_window ->> 'cutoffDaysBefore')::smallint, (p_window ->> 'cutoffAt')::time,
      (p_window ->> 'pickupFrom')::time, (p_window ->> 'pickupUntil')::time, (p_window ->> 'maxOrders')::integer,
      v_allow_modifiers, (p_window ->> 'allowNotes')::boolean
    )
    returning id into v_id;
  else
    v_before := public.order_window_snapshot(v_id);
    update public.order_windows
       set name = p_window ->> 'name', repeat_weekdays = v_weekdays, once_on = (p_window ->> 'onceOn')::date,
           opens_days_before = (p_window ->> 'opensDaysBefore')::smallint, opens_at = (p_window ->> 'opensAt')::time,
           cutoff_days_before = (p_window ->> 'cutoffDaysBefore')::smallint, cutoff_at = (p_window ->> 'cutoffAt')::time,
           pickup_from = (p_window ->> 'pickupFrom')::time, pickup_until = (p_window ->> 'pickupUntil')::time,
           max_orders = (p_window ->> 'maxOrders')::integer, allow_modifiers = v_allow_modifiers,
           allow_notes = (p_window ->> 'allowNotes')::boolean
     where id = v_id and store_id = p_store_id and deleted_at is null;
    if not found then
      raise exception using message = 'NOT_FOUND';
    end if;
  end if;

  create temporary table if not exists pg_temp.window_items (
    menu_item_id uuid primary key, max_qty integer, fixed uuid[]
  ) on commit drop;
  truncate pg_temp.window_items;
  insert into pg_temp.window_items
  select (i ->> 'menuItemId')::uuid, (i ->> 'maxQty')::integer,
         case when v_allow_modifiers then '{}'::uuid[]
              else coalesce((select array_agg(o::uuid order by o) from jsonb_array_elements_text(i -> 'fixedOptionIds') o),
                            '{}') end
    from jsonb_array_elements(p_items) i;

  if exists (
    select 1 from pg_temp.window_items t
     where not exists (select 1 from public.menu_items m
                        where m.id = t.menu_item_id and m.store_id = p_store_id and m.archived_at is null)
  ) then
    raise exception using message = 'ITEM_NOT_FOUND';
  end if;
  if exists (
    select 1 from pg_temp.window_items t, unnest(t.fixed) f(option_id)
     where not exists (
       select 1 from public.modifier_options o
         join public.modifier_groups g on g.id = o.group_id and g.archived_at is null
         join public.menu_item_modifier_groups l on l.group_id = g.id and l.menu_item_id = t.menu_item_id
        where o.id = f.option_id and o.archived_at is null)
  ) then
    raise exception using message = 'MODIFIER_NOT_FOUND';
  end if;
  -- Options off: the batch is cooked to one recipe, so every group's fixed choice must be one a customer could make.
  if not v_allow_modifiers and exists (
    select 1 from pg_temp.window_items t
      join public.menu_item_modifier_groups l on l.menu_item_id = t.menu_item_id
      join public.modifier_groups g on g.id = l.group_id and g.archived_at is null
     where (select count(*) from public.modifier_options o where o.group_id = g.id and o.id = any (t.fixed))
           not between g.min_select and g.max_select
  ) then
    raise exception using message = 'MODIFIER_CHOICE_REQUIRED';
  end if;

  delete from public.order_window_items i
   where i.window_id = v_id and not exists (select 1 from pg_temp.window_items t where t.menu_item_id = i.menu_item_id);
  insert into public.order_window_items (window_id, menu_item_id, max_qty, fixed_modifier_option_ids)
  select v_id, menu_item_id, max_qty, fixed from pg_temp.window_items
  on conflict (window_id, menu_item_id) do update
    set max_qty = excluded.max_qty, fixed_modifier_option_ids = excluded.fixed_modifier_option_ids;

  v_after := public.order_window_snapshot(v_id);
  if v_before is not null and v_before = v_after then
    return v_id;
  end if;

  -- The window's own columns are audited by its trigger; its items live in another table, so their change is
  -- written here, in the same transaction (as set_store_hours does).
  if coalesce(v_before -> 'items', '[]'::jsonb) is distinct from v_after -> 'items' then
    insert into public.audit_log (
      actor_type, actor_id, actor_role, store_id, action, entity_type, entity_id, changes, request_id
    )
    values (
      coalesce(p_actor ->> 'type', 'SYSTEM')::public.actor_type,
      (p_actor ->> 'id')::uuid,
      coalesce(p_actor ->> 'storeRole', p_actor ->> 'role'),
      p_store_id,
      'order_window.changed',
      'order_window',
      v_id::text,
      jsonb_build_object('items', jsonb_build_array(v_before -> 'items', v_after -> 'items')),
      nullif(p_request_id, '')
    );
  end if;

  -- Runs in place, so a run keeps its id (a customer's cart names it) while its times follow the window.
  delete from public.order_window_runs r
   where r.window_id = v_id and r.cutoff_at > p_now and r.changed_at is null
     and not exists (select 1 from public.orders o where o.window_run_id = r.id)
     and not exists (select 1 from public.order_window_schedule(v_id, p_now) s where s.pickup_on = r.occurrence_on);
  update public.order_window_runs r
     set opens_at = s.opens_at, cutoff_at = s.cutoff_at, pickup_from = s.pickup_from, pickup_until = s.pickup_until
    from public.order_window_schedule(v_id, p_now) s
   where r.window_id = v_id and r.occurrence_on = s.pickup_on and r.cutoff_at > p_now and r.changed_at is null
     and not exists (select 1 from public.orders o where o.window_run_id = r.id)
     and (r.opens_at, r.cutoff_at, r.pickup_from, r.pickup_until)
         is distinct from (s.opens_at, s.cutoff_at, s.pickup_from, s.pickup_until);
  perform public.fill_order_window_runs(p_now, v_id);

  perform public.emit_event('order_window.saved', 'order_window', v_id, p_store_id, '{}'::jsonb, p_actor, p_request_id);
  return v_id;
end;
$$;

-- "Change this one" or "Skip" on one run of this store's live pre-order. `p_change` is either {"skipped": bool} or the
-- run's day and times, store-local, in the window's own terms (pickupOn, opensDaysBefore, opensAt, cutoffDaysBefore,
-- cutoffAt, pickupFrom, pickupUntil; the two opening fields may be left out to keep the run's opening). Returns false
-- when it changes nothing (no event). Raises NOT_FOUND, INVALID_STATUS_TRANSITION (the run's pickup is over),
-- VALIDATION_ERROR (times out of order, or the pickup over) and ORDER_WINDOW_RUN_EXISTS (another run of this pre-order
-- is on that day).
create function public.change_order_window_run(
  p_store_id uuid,
  p_window_id uuid,
  p_run_id uuid,
  p_change jsonb,
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_run public.order_window_runs;
  v_tz text;
  v_day date;
  v_new public.order_window_runs;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select r.* into v_run
    from public.order_window_runs r
    join public.order_windows w on w.id = r.window_id and w.deleted_at is null
   where r.id = p_run_id and r.window_id = p_window_id and r.store_id = p_store_id
     for update of r;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_run.pickup_until <= p_now then
    raise exception using message = 'INVALID_STATUS_TRANSITION';
  end if;

  v_new := v_run;
  if p_change ? 'skipped' then
    v_new.skipped := (p_change ->> 'skipped')::boolean;
  else
    select timezone into v_tz from public.stores where id = p_store_id;
    v_day := (p_change ->> 'pickupOn')::date;
    v_new.pickup_on := v_day;
    -- Left out, the opening stays as stored (an opens-now one-off's to the second), so an unchanged save is no change.
    if p_change ? 'opensAt' then
      v_new.opens_at := public.order_window_instant(v_day, (p_change ->> 'opensDaysBefore')::integer,
                                                    (p_change ->> 'opensAt')::time, v_tz);
    end if;
    v_new.cutoff_at := public.order_window_instant(v_day, (p_change ->> 'cutoffDaysBefore')::integer,
                                                   (p_change ->> 'cutoffAt')::time, v_tz);
    v_new.pickup_from := public.order_window_instant(v_day, 0, (p_change ->> 'pickupFrom')::time, v_tz);
    v_new.pickup_until := public.order_window_instant(v_day, 0, (p_change ->> 'pickupUntil')::time, v_tz);
    if not (v_new.opens_at < v_new.cutoff_at and v_new.cutoff_at <= v_new.pickup_from
            and v_new.pickup_from < v_new.pickup_until and v_new.pickup_until > p_now) then
      raise exception using message = 'VALIDATION_ERROR';
    end if;
    if v_day <> v_run.pickup_on and exists (
      select 1 from public.order_window_runs where window_id = p_window_id and pickup_on = v_day
    ) then
      raise exception using message = 'ORDER_WINDOW_RUN_EXISTS';
    end if;
  end if;

  if (v_new.pickup_on, v_new.opens_at, v_new.cutoff_at, v_new.pickup_from, v_new.pickup_until, v_new.skipped)
     = (v_run.pickup_on, v_run.opens_at, v_run.cutoff_at, v_run.pickup_from, v_run.pickup_until, v_run.skipped) then
    return false;
  end if;

  update public.order_window_runs
     set pickup_on = v_new.pickup_on, opens_at = v_new.opens_at, cutoff_at = v_new.cutoff_at,
         pickup_from = v_new.pickup_from, pickup_until = v_new.pickup_until, skipped = v_new.skipped, changed_at = p_now
   where id = p_run_id;

  perform public.emit_event(
    case when v_new.skipped and not v_run.skipped then 'order_window.run_skipped' else 'order_window.run_changed' end,
    'order_window_run', p_run_id, p_store_id, jsonb_build_object('windowId', p_window_id), p_actor, p_request_id
  );
  return true;
end;
$$;

-- Ends one of this store's pre-orders: its future runs without orders go; a run with orders stays, so its customers
-- still collect. Returns false when it was already deleted (no event); another store's, or an unknown id, is NOT_FOUND.
create function public.delete_order_window(
  p_store_id uuid,
  p_window_id uuid,
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_window public.order_windows;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select * into v_window from public.order_windows where id = p_window_id and store_id = p_store_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_window.deleted_at is not null then
    return false;
  end if;

  update public.order_windows set deleted_at = p_now where id = p_window_id;
  -- Every run whose pickup is not over, orders closed or not: one without orders has no one to serve.
  delete from public.order_window_runs r
   where r.window_id = p_window_id and r.pickup_until > p_now
     and not exists (select 1 from public.orders o where o.window_run_id = r.id);

  perform public.emit_event('order_window.deleted', 'order_window', p_window_id, p_store_id, '{}'::jsonb, p_actor,
                            p_request_id);
  return true;
end;
$$;

revoke execute on function
  public.order_window_minute(smallint, time),
  public.order_window_instant(date, integer, time, text),
  public.order_window_schedule(uuid, timestamptz),
  public.order_window_snapshot(uuid),
  public.fill_order_window_runs(timestamptz, uuid),
  public.save_order_window(uuid, uuid, jsonb, jsonb, integer, jsonb, text, timestamptz),
  public.change_order_window_run(uuid, uuid, uuid, jsonb, jsonb, text, timestamptz),
  public.delete_order_window(uuid, uuid, jsonb, text, timestamptz)
from public, anon, authenticated;
grant execute on function
  public.order_window_minute(smallint, time),
  public.order_window_instant(date, integer, time, text),
  public.order_window_schedule(uuid, timestamptz),
  public.order_window_snapshot(uuid),
  public.fill_order_window_runs(timestamptz, uuid),
  public.save_order_window(uuid, uuid, jsonb, jsonb, integer, jsonb, text, timestamptz),
  public.change_order_window_run(uuid, uuid, uuid, jsonb, jsonb, text, timestamptz),
  public.delete_order_window(uuid, uuid, jsonb, text, timestamptz)
to service_role;

-- 21:45 UTC is 03:15 IST, after the night's purges. Each run is made weeks ahead, so a day's precision is enough.
select cron.schedule('fill-order-window-runs', '45 21 * * *', $$select public.fill_order_window_runs()$$);

insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'order_windows',
  'Pre-orders: customers see and order a store''s pre-order items for a set pickup time (P7-B.5).',
  false,
  true
);
