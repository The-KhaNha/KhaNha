-- Costs and expenses (P7.2, P7 PR 13): what a store says a dish or an add-on costs it, from which day, and what it
-- spends. Bookkeeping a manager or owner types in; no money moves. A cost applies from effective_from and is never
-- snapshotted on the order, so one entered late corrects the days after it. A brand template's costs are its branches'
-- defaults. set_item_cost, set_option_cost, add_expense and delete_expense are the only writers.

create table public.menu_item_costs (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  menu_item_id uuid not null references public.menu_items (id) on delete cascade,
  unit_cost_paise bigint not null check (unit_cost_paise between 0 and 10000000),
  effective_from date not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (menu_item_id, effective_from)
);
create index menu_item_costs_store_idx on public.menu_item_costs (store_id);
create index menu_item_costs_created_by_idx on public.menu_item_costs (created_by);

create table public.modifier_option_costs (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  modifier_option_id uuid not null references public.modifier_options (id) on delete cascade,
  unit_cost_paise bigint not null check (unit_cost_paise between 0 and 10000000),
  effective_from date not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (modifier_option_id, effective_from)
);
create index modifier_option_costs_store_idx on public.modifier_option_costs (store_id);
create index modifier_option_costs_created_by_idx on public.modifier_option_costs (created_by);

create type public.expense_category as enum
  ('RENT', 'SALARIES', 'UTILITIES', 'INGREDIENTS', 'PACKAGING', 'MAINTENANCE', 'MARKETING', 'OTHER');

create table public.store_expenses (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  category public.expense_category not null,
  amount_paise bigint not null check (amount_paise between 1 and 1000000000),
  incurred_on date not null,
  -- MONTHLY: the amount belongs to the whole calendar month of incurred_on, spread evenly over its days.
  recurrence text not null default 'ONE_TIME' check (recurrence in ('ONE_TIME', 'MONTHLY')),
  note text check (char_length(note) <= 200),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index store_expenses_store_idx on public.store_expenses (store_id, incurred_on desc) where deleted_at is null;
create index store_expenses_created_by_idx on public.store_expenses (created_by);

alter table public.menu_item_costs enable row level security;
alter table public.modifier_option_costs enable row level security;
alter table public.store_expenses enable row level security;
revoke all on table public.menu_item_costs, public.modifier_option_costs, public.store_expenses
  from public, anon, authenticated;
grant select, insert, update, delete on table
  public.menu_item_costs, public.modifier_option_costs, public.store_expenses
  to service_role;

create trigger menu_item_costs_audit
  after insert or update on public.menu_item_costs
  for each row execute function public.audit_row_change(
    'item_cost.set', 'menu_item_id', 'unit_cost_paise', 'effective_from'
  );
create trigger modifier_option_costs_audit
  after insert or update on public.modifier_option_costs
  for each row execute function public.audit_row_change(
    'option_cost.set', 'modifier_option_id', 'unit_cost_paise', 'effective_from'
  );
-- Not the note: free text a person typed.
create trigger store_expenses_audit
  after insert or update on public.store_expenses
  for each row execute function public.audit_row_change(
    'expense.changed', 'category', 'amount_paise', 'incurred_on', 'recurrence', 'deleted_at'
  );

-- The cost of one unit of an item on a day: its own latest cost by then, else its template item's. No row: not known.
create function public.item_cost_on(p_menu_item_id uuid, p_date date)
returns table (unit_cost_paise bigint, effective_from date, from_template boolean)
language sql
stable
set search_path = ''
as $$
  select c.unit_cost_paise, c.effective_from, c.menu_item_id <> p_menu_item_id
    from public.menu_item_costs c
   where c.menu_item_id in (
           p_menu_item_id, (select i.template_item_id from public.menu_items i where i.id = p_menu_item_id)
         )
     and c.effective_from <= p_date
   order by (c.menu_item_id = p_menu_item_id) desc, c.effective_from desc
   limit 1;
$$;

create function public.option_cost_on(p_option_id uuid, p_date date)
returns table (unit_cost_paise bigint, effective_from date, from_template boolean)
language sql
stable
set search_path = ''
as $$
  select c.unit_cost_paise, c.effective_from, c.modifier_option_id <> p_option_id
    from public.modifier_option_costs c
   where c.modifier_option_id in (
           p_option_id, (select o.template_option_id from public.modifier_options o where o.id = p_option_id)
         )
     and c.effective_from <= p_date
   order by (c.modifier_option_id = p_option_id) desc, c.effective_from desc
   limit 1;
$$;

-- One order line's cost on a day: quantity × (the item's cost + its chosen options' costs). Null when the item has no
-- cost by then (the line counts as uncosted); an option with no cost adds nothing. The rollup's cogs_paise sums this.
create function public.order_line_cost(p_order_item_id uuid, p_date date)
returns bigint
language sql
stable
set search_path = ''
as $$
  select oi.quantity * (i.unit_cost_paise + coalesce((
           select sum(o.unit_cost_paise)
             from public.order_item_modifiers m
            cross join lateral public.option_cost_on(m.modifier_option_id, p_date) o
            where m.order_item_id = oi.id
         ), 0))::bigint
    from public.order_items oi
   cross join lateral public.item_cost_on(oi.menu_item_id, p_date) i
   where oi.id = p_order_item_id;
$$;

-- The cost in effect on a day for each live item of a store that has one.
create function public.store_item_costs(p_store_id uuid, p_date date)
returns table (menu_item_id uuid, unit_cost_paise bigint, effective_from date, from_template boolean)
language sql
stable
set search_path = ''
as $$
  select i.id, c.unit_cost_paise, c.effective_from, c.from_template
    from public.menu_items i
   cross join lateral public.item_cost_on(i.id, p_date) c
   where i.store_id = p_store_id and i.archived_at is null;
$$;

create function public.store_option_costs(p_store_id uuid, p_date date)
returns table (modifier_option_id uuid, unit_cost_paise bigint, effective_from date, from_template boolean)
language sql
stable
set search_path = ''
as $$
  select o.id, c.unit_cost_paise, c.effective_from, c.from_template
    from public.modifier_options o
    join public.modifier_groups g on g.id = o.group_id
   cross join lateral public.option_cost_on(o.id, p_date) c
   where g.store_id = p_store_id and g.archived_at is null and o.archived_at is null;
$$;

-- Sets an item's cost from a day on (that day's row is overwritten). False: it already said so, nothing written.
-- Another store's item is NOT_FOUND; a day after today in the store's timezone, or before 2020, is COST_DATE_INVALID.
create function public.set_item_cost(
  p_store_id uuid,
  p_menu_item_id uuid,
  p_unit_cost_paise bigint,
  p_effective_from date,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  perform 1 from public.menu_items where id = p_menu_item_id and store_id = p_store_id;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if p_effective_from < date '2020-01-01' or p_effective_from >
     (select (now() at time zone s.timezone)::date from public.stores s where s.id = p_store_id) then
    raise exception using message = 'COST_DATE_INVALID';
  end if;

  insert into public.menu_item_costs as c (store_id, menu_item_id, unit_cost_paise, effective_from, created_by)
  values (p_store_id, p_menu_item_id, p_unit_cost_paise, p_effective_from, (p_actor ->> 'id')::uuid)
  on conflict (menu_item_id, effective_from)
  do update set unit_cost_paise = excluded.unit_cost_paise, created_by = excluded.created_by
        where c.unit_cost_paise <> excluded.unit_cost_paise
  returning c.id into v_id;
  if v_id is null then
    return false;
  end if;

  perform public.emit_event(
    'item_cost.set', 'item_cost', v_id, p_store_id,
    jsonb_build_object('effectiveFrom', p_effective_from), p_actor, p_request_id
  );
  return true;
end;
$$;

create function public.set_option_cost(
  p_store_id uuid,
  p_option_id uuid,
  p_unit_cost_paise bigint,
  p_effective_from date,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  perform 1
     from public.modifier_options o
     join public.modifier_groups g on g.id = o.group_id
    where o.id = p_option_id and g.store_id = p_store_id;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if p_effective_from < date '2020-01-01' or p_effective_from >
     (select (now() at time zone s.timezone)::date from public.stores s where s.id = p_store_id) then
    raise exception using message = 'COST_DATE_INVALID';
  end if;

  insert into public.modifier_option_costs as c
    (store_id, modifier_option_id, unit_cost_paise, effective_from, created_by)
  values (p_store_id, p_option_id, p_unit_cost_paise, p_effective_from, (p_actor ->> 'id')::uuid)
  on conflict (modifier_option_id, effective_from)
  do update set unit_cost_paise = excluded.unit_cost_paise, created_by = excluded.created_by
        where c.unit_cost_paise <> excluded.unit_cost_paise
  returning c.id into v_id;
  if v_id is null then
    return false;
  end if;

  perform public.emit_event(
    'option_cost.set', 'option_cost', v_id, p_store_id,
    jsonb_build_object('effectiveFrom', p_effective_from), p_actor, p_request_id
  );
  return true;
end;
$$;

-- Records an expense. p_id is the client's own id for it, so a retry on a bad connection writes it once (false). A
-- brand template spends nothing: NOT_FOUND, as is an id another store holds.
create function public.add_expense(
  p_store_id uuid,
  p_id uuid,
  p_category public.expense_category,
  p_amount_paise bigint,
  p_incurred_on date,
  p_recurrence text,
  p_note text default null,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_timezone text;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  select timezone into v_timezone from public.stores where id = p_store_id and not is_template;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if p_incurred_on < date '2020-01-01' or p_incurred_on > (now() at time zone v_timezone)::date then
    raise exception using message = 'COST_DATE_INVALID';
  end if;

  insert into public.store_expenses
    (id, store_id, category, amount_paise, incurred_on, recurrence, note, created_by)
  values
    (p_id, p_store_id, p_category, p_amount_paise, p_incurred_on, p_recurrence, p_note, (p_actor ->> 'id')::uuid)
  on conflict (id) do nothing;
  if not found then
    perform 1 from public.store_expenses where id = p_id and store_id = p_store_id;
    if not found then
      raise exception using message = 'NOT_FOUND';
    end if;
    return false;
  end if;

  perform public.emit_event(
    'expense.added', 'expense', p_id, p_store_id,
    jsonb_build_object('incurredOn', p_incurred_on, 'recurrence', p_recurrence), p_actor, p_request_id
  );
  return true;
end;
$$;

-- Removes an expense, keeping the row. False: it was already removed. Another store's is NOT_FOUND.
create function public.delete_expense(
  p_store_id uuid,
  p_expense_id uuid,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_expense public.store_expenses;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  update public.store_expenses
     set deleted_at = now()
   where id = p_expense_id and store_id = p_store_id and deleted_at is null
   returning * into v_expense;
  if not found then
    perform 1 from public.store_expenses where id = p_expense_id and store_id = p_store_id;
    if not found then
      raise exception using message = 'NOT_FOUND';
    end if;
    return false;
  end if;

  perform public.emit_event(
    'expense.deleted', 'expense', v_expense.id, p_store_id,
    jsonb_build_object('incurredOn', v_expense.incurred_on, 'recurrence', v_expense.recurrence),
    p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function
  public.item_cost_on(uuid, date),
  public.option_cost_on(uuid, date),
  public.order_line_cost(uuid, date),
  public.store_item_costs(uuid, date),
  public.store_option_costs(uuid, date),
  public.set_item_cost(uuid, uuid, bigint, date, jsonb, text),
  public.set_option_cost(uuid, uuid, bigint, date, jsonb, text),
  public.add_expense(uuid, uuid, public.expense_category, bigint, date, text, text, jsonb, text),
  public.delete_expense(uuid, uuid, jsonb, text)
from public, anon, authenticated;
grant execute on function
  public.item_cost_on(uuid, date),
  public.option_cost_on(uuid, date),
  public.order_line_cost(uuid, date),
  public.store_item_costs(uuid, date),
  public.store_option_costs(uuid, date),
  public.set_item_cost(uuid, uuid, bigint, date, jsonb, text),
  public.set_option_cost(uuid, uuid, bigint, date, jsonb, text),
  public.add_expense(uuid, uuid, public.expense_category, bigint, date, text, text, jsonb, text),
  public.delete_expense(uuid, uuid, jsonb, text)
to service_role;
