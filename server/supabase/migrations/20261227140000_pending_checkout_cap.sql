-- Security scan 27 December 2026, F6: one customer could hold any number of unpaid checkouts. Each takes stock at once and
-- counts against a pre-order run's places for hold_ttl_seconds, so a script that never pays could keep a store's limited
-- items sold out and its runs full. ADR-009 names this bound: at most N PENDING_PAYMENT orders per user, in the database.

alter table public.site_settings
  add column max_pending_checkouts integer not null default 5
    check (max_pending_checkouts between 1 and 50);

-- On every new PENDING_PAYMENT order (create_checkout writes them, after taking the stock it holds): a customer who
-- already holds max_pending_checkouts unexpired checkouts is refused, and the refusal rolls back the stock this one took.
-- Pre-order checkouts count too: they take a run's places as an ordinary one takes stock. Times are clock_timestamp(), as
-- create_checkout's holds are: a checkout that waited on a lock must not judge expiry by its start.
-- The per-user lock makes the count and the insert one step, so checkouts sent together cannot each see room for one
-- more; create_checkout's own lock is per idempotency key. An idempotent replay returns before it inserts, so it is never
-- counted against itself.
-- Invoker rights: only create_checkout, run by service_role, writes such orders.
create function public.orders_cap_pending_checkouts()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_cap integer;
  v_held integer;
  v_first_expiry timestamptz;
begin
  perform pg_advisory_xact_lock(hashtextextended('pending_checkouts:' || new.user_id::text, 0));
  select max_pending_checkouts into v_cap from public.site_settings;
  select count(*), min(hold_expires_at)
    into v_held, v_first_expiry
    from public.orders
   where user_id = new.user_id
     and status = 'PENDING_PAYMENT'
     and hold_expires_at > clock_timestamp();
  if v_held >= v_cap then
    raise exception using
      message = 'TOO_MANY_PENDING_CHECKOUTS',
      detail = jsonb_build_object(
        'retryAfterSeconds', greatest(1, ceil(extract(epoch from v_first_expiry - clock_timestamp()))::integer)
      )::text;
  end if;
  return new;
end;
$$;

revoke execute on function public.orders_cap_pending_checkouts() from public, anon, authenticated;

-- The count's reads: a customer's live holds, among all their orders.
create index orders_user_id_pending_hold_idx
  on public.orders (user_id, hold_expires_at)
  where status = 'PENDING_PAYMENT';

create trigger orders_cap_pending_checkouts
  before insert on public.orders
  for each row
  when (new.status = 'PENDING_PAYMENT')
  execute function public.orders_cap_pending_checkouts();
