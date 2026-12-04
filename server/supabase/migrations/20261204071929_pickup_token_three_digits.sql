-- The pickup token becomes a random 3-digit number the customer says at the counter (482), instead of the store's
-- prefix and a running count (A-017): a short number is easier to call out, and staff no longer check a code before
-- handing over (pickup_qr stays off). Unique per store and business day, as before (orders_store_day_token_idx).
--
-- The counter upsert is kept: it still serialises placements at one store for the transaction, so two orders cannot
-- draw the same free number, and its count says when the day's 900 three-digit numbers are used up (then 4 digits).
-- Orders placed before this keep their A-017 tokens; stores.token_prefix is left in place, unused.
create or replace function public.next_pickup_token(p_store_id uuid, p_business_date date)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
  v_low integer;
  v_high integer;
  v_token text;
begin
  insert into public.store_token_counters as c (store_id, business_date, last_value)
  values (p_store_id, p_business_date, 1)
  on conflict (store_id, business_date) do update set last_value = c.last_value + 1
  returning last_value into v_count;

  -- 100-999 for the day's first 900 orders, then 1000-9999, then five digits: each range has a free number left when
  -- it is drawn from, so the loop below ends. A number the day already used is never drawn twice.
  if v_count <= 900 then
    v_low := 100;
    v_high := 999;
  elsif v_count <= 9900 then
    v_low := 1000;
    v_high := 9999;
  else
    v_low := 10000;
    v_high := 99999;
  end if;

  loop
    v_token := (v_low + floor(random() * (v_high - v_low + 1)))::integer::text;
    exit when not exists (
      select 1 from public.orders o
      where o.store_id = p_store_id and o.business_date = p_business_date and o.pickup_token = v_token
    );
  end loop;
  return v_token;
end;
$$;

revoke execute on function public.next_pickup_token(uuid, date) from public, anon, authenticated;
grant execute on function public.next_pickup_token(uuid, date) to service_role;

-- The QR and 6-digit check are kept but switched off: staff hand over with one tap (MANUAL) and the customer says the
-- token. An admin can turn the flag back on, for every store or a list of them, from /admin.
update public.feature_flags set enabled = false where key = 'pickup_qr';
