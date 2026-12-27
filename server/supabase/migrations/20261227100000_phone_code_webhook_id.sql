-- P7-B closing /break (security, low): Supabase Auth's Send SMS hook may deliver one call again (a retry, or a replay
-- of a signed call inside its 5-minute window), and each delivery sent the code and counted against the day's bounds.
-- A send now keeps its call's `webhook-id`; claim_phone_code answers 'REPEAT' for an id it has seen, and the hook then
-- answers 200 with no send and no count. Rows go after a day, as before: far longer than any replay window.
alter table public.phone_code_sends add column webhook_id text;
create unique index phone_code_sends_webhook_id on public.phone_code_sends (webhook_id) where webhook_id is not null;

drop function public.claim_phone_code(uuid, text, integer, integer, integer, timestamptz);
create function public.claim_phone_code(
  p_user_id uuid,
  p_phone text,
  p_user_max integer,
  p_phone_max integer,
  p_daily_max integer,
  p_now timestamptz default now(),
  p_webhook_id text default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_hash text := encode(sha256(convert_to(p_phone, 'UTF8')), 'hex');
  v_since timestamptz := p_now - interval '1 day';
begin
  -- ponytail: one lock for every send, so the counts and the insert agree; a few sends a minute at most.
  perform pg_advisory_xact_lock(hashtext('claim_phone_code'));
  delete from public.phone_code_sends where sent_at < v_since;
  if p_webhook_id is not null and exists (select 1 from public.phone_code_sends where webhook_id = p_webhook_id) then
    return 'REPEAT';
  end if;
  if (select count(*) from public.phone_code_sends where user_id = p_user_id) >= p_user_max then
    return 'USER';
  end if;
  if (select count(*) from public.phone_code_sends where phone_hash = v_hash) >= p_phone_max then
    return 'PHONE';
  end if;
  if (select count(*) from public.phone_code_sends) >= p_daily_max then
    return 'SITE';
  end if;
  insert into public.phone_code_sends (user_id, phone_hash, sent_at, webhook_id)
  values (p_user_id, v_hash, p_now, p_webhook_id);
  return 'OK';
end;
$$;
revoke execute on function public.claim_phone_code(uuid, text, integer, integer, integer, timestamptz, text)
  from public, anon, authenticated;
grant execute on function public.claim_phone_code(uuid, text, integer, integer, integer, timestamptz, text)
  to service_role;
