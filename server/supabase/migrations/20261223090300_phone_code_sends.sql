-- Security scan F3 and F8 (23 December 2026): the Send SMS hook sent Meta's billed authentication template to any
-- number a signed-in person named (a phone change) and to any proved number on a sign-in by phone, with no count per
-- account, per number or per day. Supabase Auth's own limits (one send per account every few seconds, and an hourly
-- total for the whole project) let one account spend the bill, flood strangers and use up everyone's hourly codes.
-- phone_code_sends is the last day's sends; claim_phone_code counts it and records a send, or says which bound refused
-- it: 'USER', 'PHONE' or 'SITE' (the bounds are deployment settings, RATE_LIMIT_PHONE_CODE_*). The number is kept as a
-- hash: only "the same number" is needed.
create table public.phone_code_sends (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  phone_hash text not null,
  sent_at timestamptz not null
);
create index phone_code_sends_user on public.phone_code_sends (user_id, sent_at);
create index phone_code_sends_phone on public.phone_code_sends (phone_hash, sent_at);
create index phone_code_sends_sent_at on public.phone_code_sends (sent_at);
alter table public.phone_code_sends enable row level security;
revoke all on public.phone_code_sends from public, anon, authenticated;

create function public.claim_phone_code(
  p_user_id uuid,
  p_phone text,
  p_user_max integer,
  p_phone_max integer,
  p_daily_max integer,
  p_now timestamptz default now()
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
  if (select count(*) from public.phone_code_sends where user_id = p_user_id) >= p_user_max then
    return 'USER';
  end if;
  if (select count(*) from public.phone_code_sends where phone_hash = v_hash) >= p_phone_max then
    return 'PHONE';
  end if;
  if (select count(*) from public.phone_code_sends) >= p_daily_max then
    return 'SITE';
  end if;
  insert into public.phone_code_sends (user_id, phone_hash, sent_at) values (p_user_id, v_hash, p_now);
  return 'OK';
end;
$$;
revoke execute on function public.claim_phone_code(uuid, text, integer, integer, integer, timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_phone_code(uuid, text, integer, integer, integer, timestamptz) to service_role;
