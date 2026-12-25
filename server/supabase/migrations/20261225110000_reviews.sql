-- Ratings and reviews (P7.5, P7 PR 02): a customer rates a collected order of theirs once, with stars for the café, a
-- thumb for each dish, tags and an optional comment, and may change it for 24 hours. Only verified purchases count.
-- rating_aggregates keeps each café's and each dish's count and sum of PUBLISHED ratings, recounted in the review's own
-- transaction; the shown value is computed at read time (PR 03). submit_review is the only writer.

alter table public.site_settings
  add column review_window_days integer not null default 7 check (review_window_days between 1 and 30);

create table public.store_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders (id),
  store_id uuid not null references public.stores (id),
  user_id uuid not null references public.profiles (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text check (char_length(comment) between 1 and 500),
  -- From the fixed list in LIMITS.review.tags (server/src/schemas/limits.ts).
  tags text[] not null default '{}' check (cardinality(tags) <= 10),
  -- FLAGGED: the comment tripped review_blocked_words and waits for an admin; it counts nowhere until published.
  status text not null default 'PUBLISHED' check (status in ('PUBLISHED', 'FLAGGED', 'HIDDEN')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index store_reviews_store_idx on public.store_reviews (store_id, status, created_at desc);
create index store_reviews_user_idx on public.store_reviews (user_id);

-- A thumb for one order line: 5 up, 1 down. review_id (not in the roadmap's drawing) lets an edit replace them and a
-- recount see the review's status.
create table public.item_ratings (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.store_reviews (id) on delete cascade,
  order_item_id uuid not null unique references public.order_items (id) on delete cascade,
  menu_item_id uuid not null references public.menu_items (id),
  store_id uuid not null references public.stores (id),
  user_id uuid not null references public.profiles (id) on delete cascade,
  rating smallint not null check (rating in (1, 5)),
  created_at timestamptz not null default now()
);
create index item_ratings_review_idx on public.item_ratings (review_id);
create index item_ratings_menu_item_idx on public.item_ratings (menu_item_id);
create index item_ratings_store_idx on public.item_ratings (store_id);
create index item_ratings_user_idx on public.item_ratings (user_id);

create table public.rating_aggregates (
  entity_type text not null check (entity_type in ('store', 'menu_item')),
  entity_id uuid not null,
  rating_count integer not null check (rating_count >= 0),
  rating_sum integer not null check (rating_sum >= 0),
  updated_at timestamptz not null default now(),
  primary key (entity_type, entity_id)
);

-- The words that hold a comment for an admin, matched whole and case-blind. Data, so an admin can grow it.
create table public.review_blocked_words (
  word text primary key check (word = lower(word) and char_length(word) between 2 and 40)
);
insert into public.review_blocked_words (word)
values ('fuck'), ('fucking'), ('shit'), ('bastard'), ('bitch'), ('chutiya'), ('madarchod'), ('bhenchod'), ('bhosdike');

alter table public.store_reviews enable row level security;
alter table public.item_ratings enable row level security;
alter table public.rating_aggregates enable row level security;
alter table public.review_blocked_words enable row level security;
revoke all on table public.store_reviews, public.item_ratings, public.rating_aggregates, public.review_blocked_words
  from public, anon, authenticated;
grant select, insert, update, delete on table
  public.store_reviews, public.item_ratings, public.rating_aggregates, public.review_blocked_words
  to service_role;

create trigger store_reviews_set_updated_at
  before update on public.store_reviews
  for each row execute function public.set_updated_at();

-- The status only: never the customer's words.
create trigger store_reviews_audit
  after insert or update on public.store_reviews
  for each row execute function public.audit_row_change('review.changed', 'status');

-- Recounts one café's or dish's PUBLISHED ratings into rating_aggregates. Callers hold the café's rating lock.
create function public.recount_rating(p_entity_type text, p_entity_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
  v_sum integer;
begin
  if p_entity_type = 'store' then
    select count(*), coalesce(sum(rating), 0) into v_count, v_sum
      from public.store_reviews
     where store_id = p_entity_id and status = 'PUBLISHED';
  else
    select count(*), coalesce(sum(i.rating), 0) into v_count, v_sum
      from public.item_ratings i
      join public.store_reviews r on r.id = i.review_id
     where i.menu_item_id = p_entity_id and r.status = 'PUBLISHED';
  end if;
  insert into public.rating_aggregates (entity_type, entity_id, rating_count, rating_sum, updated_at)
  values (p_entity_type, p_entity_id, v_count, v_sum, now())
  on conflict (entity_type, entity_id)
  do update set rating_count = excluded.rating_count, rating_sum = excluded.rating_sum, updated_at = excluded.updated_at;
end;
$$;
revoke execute on function public.recount_rating(text, uuid) from public, anon, authenticated;
grant execute on function public.recount_rating(text, uuid) to service_role;

-- Writes the caller's review of their order, or changes it within 24 hours of the first write. `p_items`: a jsonb list
-- of { order_item_id, rating } (5 or 1), each a line of this order, at most one per line; it replaces the earlier
-- thumbs. Returns the review's id and 'submitted', 'edited' or 'unchanged' (a repeat: nothing written, no event).
-- Someone else's order is NOT_FOUND; their own one not collected (never paid too) or outside review_window_days is
-- REVIEW_NOT_ALLOWED; past the 24 hours REVIEW_EXISTS; a line not on the order REVIEW_ITEM_INVALID.
create function public.submit_review(
  p_order_id uuid,
  p_user_id uuid,
  p_rating integer,
  p_comment text default null,
  p_tags text[] default '{}',
  p_items jsonb default '[]',
  p_actor jsonb default null,
  p_request_id text default null,
  p_now timestamptz default now()
)
returns table (review_id uuid, outcome text)
language plpgsql
set search_path = ''
as $$
declare
  v_order public.orders;
  v_window integer;
  v_review public.store_reviews;
  v_status text;
  v_old_items uuid[];
  v_item uuid;
  v_same boolean;
  v_is_new boolean;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- A deleted account writes nothing: a submit already past requireAuth when delete_own_account committed would put
  -- back the comment and tags it cleared. KEY SHARE waits for that function's FOR UPDATE and re-reads the committed
  -- row; the profile first, then the order, the same order delete_own_account takes them in.
  perform 1 from public.profiles where id = p_user_id and deleted_at is null for key share;
  if not found then
    raise exception using message = 'UNAUTHORIZED';
  end if;

  -- The order's lock: two submits of one order run one after the other, so the second edits what the first wrote.
  select * into v_order
    from public.orders
   where id = p_order_id and user_id = p_user_id
     for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  select review_window_days into v_window from public.site_settings;
  -- Null (collected before the hand-over time was kept) is outside the window too, as for complaints.
  if v_order.status <> 'COLLECTED'
     or coalesce(v_order.pickup_verified_at + make_interval(days => v_window) <= p_now, true) then
    raise exception using message = 'REVIEW_NOT_ALLOWED';
  end if;

  if exists (
    select 1
      from jsonb_to_recordset(coalesce(p_items, '[]')) as x(order_item_id uuid, rating integer)
      left join public.order_items oi on oi.id = x.order_item_id and oi.order_id = p_order_id
     where oi.id is null or x.rating not in (1, 5)
  ) or (select count(*) <> count(distinct x.order_item_id)
         from jsonb_to_recordset(coalesce(p_items, '[]')) as x(order_item_id uuid))
  then
    raise exception using message = 'REVIEW_ITEM_INVALID';
  end if;

  -- Every write of a café's ratings takes this lock first, so the recounts below see each other's rows. Dishes belong
  -- to one café, so their recounts need nothing more.
  perform pg_advisory_xact_lock(hashtextextended('rating:' || v_order.store_id::text, 0));

  select * into v_review from public.store_reviews where order_id = p_order_id;
  if v_review.id is not null and v_review.created_at + interval '24 hours' <= p_now then
    raise exception using message = 'REVIEW_EXISTS';
  end if;

  v_status := case
    when p_comment is not null and exists (
      select 1 from public.review_blocked_words w
       where lower(p_comment) ~ ('\m' || regexp_replace(w.word, '([^[:alnum:]])', '\\\1', 'g') || '\M')
    ) then 'FLAGGED'
    else 'PUBLISHED'
  end;

  v_is_new := v_review.id is null;
  if v_is_new then
    insert into public.store_reviews (order_id, store_id, user_id, rating, comment, tags, status, created_at, updated_at)
    values (p_order_id, v_order.store_id, p_user_id, p_rating, p_comment, coalesce(p_tags, '{}'), v_status, p_now, p_now)
    returning * into v_review;
    v_old_items := '{}';
  else
    select coalesce(array_agg(i.menu_item_id), '{}') into v_old_items
      from public.item_ratings i where i.review_id = v_review.id;
    select v_review.rating = p_rating
       and v_review.comment is not distinct from p_comment
       and v_review.tags = coalesce(p_tags, '{}')
       and coalesce((select jsonb_agg(jsonb_build_object('order_item_id', i.order_item_id, 'rating', i.rating)
                                        order by i.order_item_id)
                       from public.item_ratings i where i.review_id = v_review.id), '[]')
         = coalesce((select jsonb_agg(jsonb_build_object('order_item_id', x.order_item_id, 'rating', x.rating)
                                        order by x.order_item_id)
                       from jsonb_to_recordset(coalesce(p_items, '[]')) as x(order_item_id uuid, rating integer)), '[]')
      into v_same;
    if v_same then
      return query select v_review.id, 'unchanged'::text;
      return;
    end if;
    -- A review an admin hid stays hidden whatever the customer changes.
    update public.store_reviews
       set rating = p_rating, comment = p_comment, tags = coalesce(p_tags, '{}'),
           status = case when status = 'HIDDEN' then 'HIDDEN' else v_status end
     where id = v_review.id
     returning * into v_review;
    delete from public.item_ratings i where i.review_id = v_review.id;
  end if;

  insert into public.item_ratings (review_id, order_item_id, menu_item_id, store_id, user_id, rating, created_at)
  select v_review.id, oi.id, oi.menu_item_id, v_order.store_id, p_user_id, x.rating, p_now
    from jsonb_to_recordset(coalesce(p_items, '[]')) as x(order_item_id uuid, rating integer)
    join public.order_items oi on oi.id = x.order_item_id;

  perform public.recount_rating('store', v_order.store_id);
  for v_item in
    select distinct m from (
      select unnest(v_old_items) as m
      union
      select i.menu_item_id from public.item_ratings i where i.review_id = v_review.id
    ) t
  loop
    perform public.recount_rating('menu_item', v_item);
  end loop;

  perform public.emit_event(
    case when v_is_new then 'review.submitted' else 'review.edited' end,
    'review', v_review.id, v_order.store_id,
    jsonb_build_object('orderId', p_order_id, 'rating', p_rating, 'status', v_review.status), p_actor, p_request_id
  );
  return query select v_review.id, (case when v_is_new then 'submitted' else 'edited' end)::text;
end;
$$;
revoke execute on function public.submit_review(uuid, uuid, integer, text, text[], jsonb, jsonb, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.submit_review(uuid, uuid, integer, text, text[], jsonb, jsonb, text, timestamptz)
  to service_role;

insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'reviews',
  'Customers can rate a collected order (stars for the café, a thumbs up or down for each dish, and a short comment) for a few days after picking it up. When off, no one can leave a rating.',
  false,
  true
);

-- The demo reset truncates orders, which store_reviews and item_ratings reference: it wipes the ratings with them,
-- and the totals made from them (re-created from 20261220100300_payment_events.sql, same signature and grants).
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
  truncate public.item_ratings, public.store_reviews, public.rating_aggregates, public.ledger_entries,
    public.ledger_transactions, public.ledger_accounts, public.complaints, public.refunds, public.payments,
    public.order_item_modifiers, public.order_items, public.orders restart identity;
  insert into public.ledger_accounts (type)
  select t from unnest(enum_range(null::public.ledger_account_type)) as t where t <> 'VENDOR_PAYABLE';
  alter table public.ledger_entries enable trigger ledger_entries_no_truncate;
  alter table public.ledger_transactions enable trigger ledger_transactions_no_truncate;
end;
$$;

-- An account deletion keeps the person's ratings as anonymous stars and thumbs, so scores do not move, and clears the
-- comment and tags, the part they wrote (re-created from 20261223110000_break_fixes.sql, same signature and grants).
create or replace function public.delete_own_account(
  p_user_id uuid,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
-- Definer, as every transition function: the audit triggers it fires write audit_log as its owner.
security definer
set search_path = ''
as $$
declare
  v_profile record;
  v_reason text;
  v_stores uuid[];
  v_orders integer;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- FOR UPDATE, not NO KEY UPDATE: a checkout inserting an order takes KEY SHARE on this row for its foreign key, so
  -- it waits for this transaction, and every order placed before it is seen by the checks below.
  select id, role, deleted_at into v_profile from public.profiles where id = p_user_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_profile.deleted_at is not null then
    return false;
  end if;

  v_reason := case
    when v_profile.role = 'ADMIN' then 'ADMIN'
    when exists (select 1 from public.brands where owner_id = p_user_id) then 'BRAND_OWNER'
    when exists (
      select 1 from public.orders
       where user_id = p_user_id
         and status in ('PENDING_PAYMENT', 'AWAITING_ACCEPTANCE', 'PLACED', 'PREPARING', 'READY')
    ) then 'LIVE_ORDER'
    when exists (
      select 1 from public.payments p join public.orders o on o.id = p.order_id
       where o.user_id = p_user_id and p.state in ('CREATED', 'PENDING')
         -- An abandoned checkout's payment the reconciler stopped looking for (PAYMENT_LOOKBACK_HOURS in
         -- server/src/jobs/reconcile.ts) can no longer settle: it holds nothing up.
         and not (o.status = 'ABANDONED' and o.hold_expires_at < now() - interval '24 hours')
    ) or exists (
      select 1 from public.refunds r join public.orders o on o.id = r.order_id
       where o.user_id = p_user_id and r.state <> 'PROCESSED'
    ) then 'MONEY_PENDING'
    when exists (
      select 1 from public.complaints where user_id = p_user_id and status in ('OPEN', 'ESCALATED')
    ) then 'OPEN_COMPLAINT'
  end;
  if v_reason is not null then
    raise exception using message = 'ACCOUNT_IN_USE', detail = jsonb_build_object('reason', v_reason)::text;
  end if;

  -- The orders keep their amounts, items and history; the name, phone and note that identify the person go.
  update public.orders
     set customer_name = 'Deleted customer', customer_phone = null, note = null
   where user_id = p_user_id;
  get diagnostics v_orders = row_count;

  -- Their ratings keep counting, as anonymous stars and thumbs; the words they chose (comment and tags) go.
  update public.store_reviews set comment = null, tags = '{}' where user_id = p_user_id;

  -- Audited by store_memberships_audit (a delete records the old values), under the actor set above.
  with gone as (delete from public.store_memberships where user_id = p_user_id returning store_id)
  select coalesce(array_agg(store_id), '{}') into v_stores from gone;

  delete from public.push_subscriptions where user_id = p_user_id;
  delete from public.notifications where user_id = p_user_id;
  delete from public.session_activity where user_id = p_user_id;

  update public.profiles
     set name = 'Deleted customer', email = 'deleted-' || p_user_id || '@deleted.invalid', phone = null,
         deleted_at = now()
   where id = p_user_id;

  -- Ids and counts only: the event outlives nothing personal.
  perform public.emit_event(
    'account.deleted', 'profile', p_user_id, null,
    jsonb_build_object('ordersAnonymised', v_orders, 'storesLeft', to_jsonb(v_stores)),
    p_actor, p_request_id
  );
  return true;
end;
$$;
