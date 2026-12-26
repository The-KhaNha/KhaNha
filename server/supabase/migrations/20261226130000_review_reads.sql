-- Reviews, the reads and moderation (P7.5, P7 PR 03): the settings that turn rating totals into a shown score, a
-- café's report of a review (it waits for an admin, FLAGGED), and an admin's decision (published or hidden). Both writes
-- recount the totals in their own transaction under the café's rating lock, as submit_review does.

-- The shown score is (C × m + Σ) / (C + n), C = rating_prior_weight and m = rating_prior_mean, and nothing is shown
-- under rating_min_count ratings (server/src/domain/ratings.ts).
alter table public.site_settings
  add column rating_min_count integer not null default 5 check (rating_min_count between 1 and 100),
  add column rating_prior_mean numeric(3, 2) not null default 4.00 check (rating_prior_mean between 1 and 5),
  add column rating_prior_weight integer not null default 10 check (rating_prior_weight between 0 and 1000);

-- Who reported a review and why (a café's manager or owner), and who decided it and why (an admin). The audit trigger
-- records the status change only; the reasons stay on the row.
alter table public.store_reviews
  add column reported_reason text check (char_length(reported_reason) between 1 and 200),
  add column reported_at timestamptz,
  add column reported_by uuid references public.profiles (id) on delete set null,
  add column moderated_reason text check (char_length(moderated_reason) between 1 and 200),
  add column moderated_at timestamptz,
  add column moderated_by uuid references public.profiles (id) on delete set null;
-- The admin's queue: one status, newest first, across every café.
create index store_reviews_status_idx on public.store_reviews (status, created_at desc);
create index store_reviews_reported_by_idx on public.store_reviews (reported_by);
create index store_reviews_moderated_by_idx on public.store_reviews (moderated_by);

-- A café's manager or owner reports a PUBLISHED review of their café: it becomes FLAGGED, counts nowhere and waits for
-- an admin. Returns false, writing nothing, when the review is not PUBLISHED (a repeat, or one already flagged or
-- hidden). A review of another café is NOT_FOUND.
create function public.report_review(
  p_store_id uuid,
  p_review_id uuid,
  p_reason text,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_review public.store_reviews;
  v_item uuid;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- The same lock submit_review takes, so the recount below sees every other write of this café's ratings.
  perform pg_advisory_xact_lock(hashtextextended('rating:' || p_store_id::text, 0));

  select * into v_review
    from public.store_reviews
   where id = p_review_id and store_id = p_store_id
     for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_review.status <> 'PUBLISHED' then
    return false;
  end if;

  update public.store_reviews
     set status = 'FLAGGED',
         reported_reason = p_reason,
         -- The write's own time, inside the lock: a transaction's now() is when it began, which could put a report
         -- that waited behind a decision before that decision.
         reported_at = clock_timestamp(),
         reported_by = case when p_actor ->> 'type' = 'USER' then (p_actor ->> 'id')::uuid end
   where id = p_review_id;

  perform public.recount_rating('store', p_store_id);
  for v_item in select distinct i.menu_item_id from public.item_ratings i where i.review_id = p_review_id loop
    perform public.recount_rating('menu_item', v_item);
  end loop;

  -- The reason is free text: it stays on the row, never in the event.
  perform public.emit_event(
    'review.reported', 'review', p_review_id, p_store_id,
    jsonb_build_object('from', 'PUBLISHED', 'to', 'FLAGGED'), p_actor, p_request_id
  );
  return true;
end;
$$;
revoke execute on function public.report_review(uuid, uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.report_review(uuid, uuid, text, jsonb, text) to service_role;

-- An admin publishes or hides a review, with a reason. Returns false, writing nothing, when it already has that status.
-- An unknown review is NOT_FOUND.
create function public.moderate_review(
  p_review_id uuid,
  p_status text,
  p_reason text,
  p_actor jsonb default null,
  p_request_id text default null
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_store_id uuid;
  v_review public.store_reviews;
  v_item uuid;
begin
  -- The API sends only these two; anything else is a bug in the caller.
  if p_status not in ('PUBLISHED', 'HIDDEN') then
    raise exception 'moderate_review: status must be PUBLISHED or HIDDEN, not %', p_status;
  end if;
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  -- The café's rating lock before the row's, the order submit_review and report_review take them in.
  select store_id into v_store_id from public.store_reviews where id = p_review_id;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('rating:' || v_store_id::text, 0));

  select * into v_review from public.store_reviews where id = p_review_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND';
  end if;
  if v_review.status = p_status then
    return false;
  end if;

  update public.store_reviews
     set status = p_status,
         moderated_reason = p_reason,
         moderated_at = clock_timestamp(),
         moderated_by = case when p_actor ->> 'type' = 'USER' then (p_actor ->> 'id')::uuid end
   where id = p_review_id;

  perform public.recount_rating('store', v_review.store_id);
  for v_item in select distinct i.menu_item_id from public.item_ratings i where i.review_id = p_review_id loop
    perform public.recount_rating('menu_item', v_item);
  end loop;

  perform public.emit_event(
    'review.moderated', 'review', p_review_id, v_review.store_id,
    jsonb_build_object('from', v_review.status, 'to', p_status), p_actor, p_request_id
  );
  return true;
end;
$$;
revoke execute on function public.moderate_review(uuid, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.moderate_review(uuid, text, text, jsonb, text) to service_role;

-- A customer's edit must not lift a café's pending report (re-created from 20261225110000_reviews.sql; same signature,
-- so its grants stay).
create or replace function public.submit_review(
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
    -- A review an admin hid stays hidden whatever the customer changes, and one a café reported stays FLAGGED until an
    -- admin decides. A decision older than the report (an earlier report's) does not count.
    update public.store_reviews
       set rating = p_rating, comment = p_comment, tags = coalesce(p_tags, '{}'),
           status = case
             when status = 'HIDDEN' then 'HIDDEN'
             when status = 'FLAGGED' and reported_at is not null
                  and (moderated_at is null or moderated_at < reported_at) then 'FLAGGED'
             else v_status
           end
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

-- The rating prompt (review.prompt) is queued 30 minutes after order.collected the way the pickup reminder is, so the
-- delayed send takes it too (re-created from 20261221160000_order_deadlines.sql; same signature, so its grants stay).
create or replace function public.queue_send_delayed(p_queue text, p_message jsonb, p_delay_seconds integer)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_delay_seconds is null or p_delay_seconds not between 0 and 86400 then
    raise exception using message = 'VALIDATION_ERROR';
  end if;
  -- Only what it exists for: a pickup reminder or a rating prompt on the notification queue. Any other queue or message
  -- goes through emit_event, which records the event and routes it by subscription.
  if p_queue is distinct from 'q_notifications'
     or p_message ->> 'type' is null
     or p_message ->> 'type' not in ('pickup.reminder', 'review.prompt') then
    raise exception using message = 'VALIDATION_ERROR';
  end if;
  return (select pgmq.send(p_queue, p_message, p_delay_seconds));
end;
$$;
