-- Cancellation policies (P5 PR 04, P5.8; docs/PAYMENTS.md "Cancellation policies"). Versions per store, one active;
-- a store with none uses STANDARD as version 0 (decided by the API, domain/cancellation.ts). The rules are validated
-- by the API before they reach set_cancellation_policy, the only writer. Checkout (PR 05) snapshots the active
-- version onto the order, so a version is never edited, only retired by the next one.

create table public.cancellation_policies (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores (id) on delete cascade,
  version integer not null check (version > 0),
  template text not null check (template in ('FLEXIBLE', 'STANDARD', 'STRICT', 'CUSTOM')),
  -- At most 10 rules today (two fixed stages, two of up to four); the bound only stops a runaway payload.
  rules jsonb not null check (jsonb_typeof(rules) = 'array' and jsonb_array_length(rules) between 1 and 20),
  -- summarise() of the longest valid custom policy (eight rules) runs past 300 characters; 1000 leaves it room.
  summary text not null check (char_length(summary) between 1 and 1000),
  is_active boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (store_id, version)
);
create unique index cancellation_policies_one_active_idx on public.cancellation_policies (store_id) where is_active;
create index cancellation_policies_created_by_idx on public.cancellation_policies (created_by);

alter table public.cancellation_policies enable row level security;
revoke all on table public.cancellation_policies from public, anon, authenticated, service_role;
grant select on table public.cancellation_policies to service_role;

-- A version an order may have agreed to stays as it was. Two changes only: the active one retired, and its author
-- cleared when their profile is deleted (`on delete set null`, which must not block deleting an account).
create function public.cancellation_policies_keep_versions()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.is_active and not old.is_active)
     or (new.created_by is not null and new.created_by is distinct from old.created_by)
     or (to_jsonb(new) - 'is_active' - 'created_by') is distinct from (to_jsonb(old) - 'is_active' - 'created_by') then
    raise exception 'a cancellation policy version is never changed, only retired';
  end if;
  return new;
end;
$$;

create trigger cancellation_policies_keep_versions
  before update on public.cancellation_policies
  for each row execute function public.cancellation_policies_keep_versions();
revoke execute on function public.cancellation_policies_keep_versions() from public, anon, authenticated, service_role;

create trigger cancellation_policies_audit
  after insert on public.cancellation_policies
  for each row execute function public.audit_row_change(
    'cancellation_policy.changed', 'version', 'template', 'rules', 'summary'
  );

-- The highest fee a policy may keep, in whole percent; the API refuses a policy above it and caps every refund at it.
alter table public.site_settings
  add column max_cancellation_fee_percent integer not null default 50
    check (max_cancellation_fee_percent between 0 and 100);

-- Writes the store's next version and makes it the active one. A policy equal to the active one changes nothing,
-- emits nothing and returns the active version. Returns the active version.
create function public.set_cancellation_policy(
  p_store_id uuid,
  p_template text,
  p_rules jsonb,
  p_summary text,
  p_actor jsonb default null,
  p_request_id text default null
)
-- Security definer: the API's role may only read the table, and the audit row is written as the owner.
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active public.cancellation_policies;
  v_version integer;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- One writer per store at a time, so two saves cannot both take the same next version.
  perform 1 from public.stores where id = p_store_id for no key update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;

  select * into v_active from public.cancellation_policies where store_id = p_store_id and is_active;
  if found and v_active.template = p_template and v_active.rules = p_rules and v_active.summary = p_summary then
    return v_active.version;
  end if;

  select coalesce(max(version), 0) + 1 into v_version from public.cancellation_policies where store_id = p_store_id;
  update public.cancellation_policies set is_active = false where store_id = p_store_id and is_active;
  insert into public.cancellation_policies (store_id, version, template, rules, summary, is_active, created_by)
  values (p_store_id, v_version, p_template, p_rules, p_summary, true, (p_actor ->> 'id')::uuid);

  perform public.emit_event(
    'policy.changed', 'store', p_store_id, p_store_id, jsonb_build_object('version', v_version), p_actor, p_request_id
  );
  return v_version;
end;
$$;

revoke execute on function public.set_cancellation_policy(uuid, text, jsonb, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.set_cancellation_policy(uuid, text, jsonb, text, jsonb, text) to service_role;

-- From the body in 20261114083650_modifier_copies.sql; new: a branch starts with its template's active policy. Also
-- fixed: the template was read in the same statement that made it, whose snapshot cannot see the new row, so a brand
-- with no template yet got a branch copied from nothing (a not-null failure); it is now made first, then read.
create or replace function public.create_store_from_template(
  p_brand_id uuid,
  p_name text,
  p_slug text,
  p_area text default null,
  p_address_line text default null,
  p_actor jsonb default null,
  p_request_id text default null
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_template_id uuid;
  v_template record;
  v_store uuid;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);
  v_template_id := public.ensure_brand_template(p_brand_id, p_actor, p_request_id);
  select * into v_template from public.stores where id = v_template_id;

  insert into public.stores (
    brand_id, name, slug, area, address_line, tagline, description, image_url, timezone, prep_time_min_minutes,
    prep_time_max_minutes, max_quantity_per_item, low_stock_threshold, staff_order_list_limit,
    last_order_minutes_before_close, status
  )
  values (
    p_brand_id, p_name, p_slug, p_area, p_address_line, v_template.tagline, v_template.description,
    v_template.image_url, v_template.timezone, v_template.prep_time_min_minutes, v_template.prep_time_max_minutes,
    v_template.max_quantity_per_item, v_template.low_stock_threshold, v_template.staff_order_list_limit,
    v_template.last_order_minutes_before_close, 'DRAFT'
  )
  returning id into v_store;

  insert into public.menu_items (
    store_id, category, name, description, price_paise, image_url, image_variants, diet, is_available, is_popular,
    sort_order, stock_quantity, template_item_id
  )
  select v_store, category, name, description, price_paise, image_url, image_variants, diet, is_available, is_popular,
         sort_order, stock_quantity, id
    from public.menu_items
   where store_id = v_template.id and archived_at is null;

  perform public.copy_template_modifiers(array(select id from public.menu_items where store_id = v_store), false);

  perform public.emit_event(
    'store.created', 'store', v_store, v_store,
    jsonb_build_object('brandId', p_brand_id, 'templateStoreId', v_template.id), p_actor, p_request_id
  );

  -- Through the writer, so the copy is audited and announced like any save; a template with none leaves the default.
  perform public.set_cancellation_policy(v_store, p.template, p.rules, p.summary, p_actor, p_request_id)
     from public.cancellation_policies p
    where p.store_id = v_template.id and p.is_active;
  return v_store;
end;
$$;
