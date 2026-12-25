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
         reported_at = now(),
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
         moderated_at = now(),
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
