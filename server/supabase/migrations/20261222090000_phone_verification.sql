-- P15 PR 3 (parts 07 and 08): the phone is proved by Supabase Auth's own code (updateUser({ phone }), then verifyOtp
-- type phone_change), which its Send SMS hook asks the API to deliver on WhatsApp (POST /api/webhooks/auth-sms). A
-- confirmed number is copied to the profile here, in Supabase Auth's own transaction, so nothing depends on the browser
-- finishing. Numbers are stored with their country code: a bare 10-digit one is an Indian number.

-- Every number keeps its country code (the user, 22 December 2026), the API's rule (schemas/common.ts withCountryCode):
-- a bare 10-digit number (or 11 with a trunk 0) is Indian, a bare 11-15-digit one is a whole number missing its +.
create or replace function public.profile_phone(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when v ~ '^0?[0-9]{10}$' then '+91' || right(v, 10)
    when v ~ '^[0-9]{11,15}$' then '+' || v
    when v ~ '^\+[0-9]{10,15}$' then v
  end
  from (select regexp_replace(btrim(p_phone), '[[:space:]()-]', '', 'g') as v) n;
$$;

-- The profiles' numbers saved before the country code was asked for. An order keeps the number as it was typed.
update public.profiles
   set phone = public.profile_phone(phone)
 where phone !~ '^\+';

-- Supabase Auth confirmed a number (a phone change's code): it becomes the profile's, verified. Supabase stores it
-- without the +. An admin never verifies this way (the hook sends an admin no code), and a deleted profile keeps
-- nothing, so neither is written.
create function public.handle_phone_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor jsonb := jsonb_build_object('type', 'USER', 'id', new.id);
begin
  if new.phone_confirmed_at is null or coalesce(new.phone, '') = '' then
    return new;
  end if;
  perform set_config('app.actor', v_actor::text, true);
  -- link_whatsapp's lock on this number: the two writers of a proved number decide one at a time.
  perform pg_advisory_xact_lock(hashtext('link_whatsapp:' || new.phone));
  -- One person, one phone: a number another customer proved meanwhile (a WhatsApp link) fails this confirmation, so
  -- Supabase Auth's own record rolls back with it and the person is never told the number is theirs.
  if exists (
    select 1 from public.profiles o
     where o.id <> new.id and o.phone_verified_at is not null and o.role <> 'ADMIN'
       and o.phone like '+%' and regexp_replace(o.phone, '[^0-9]', '', 'g') = new.phone
  ) then
    raise exception 'PHONE_TAKEN' using detail = '{}';
  end if;

  update public.profiles
     set phone = '+' || new.phone,
         phone_verified_at = new.phone_confirmed_at
   where id = new.id
     and role <> 'ADMIN'
     and deleted_at is null;
  if not found then
    return new;
  end if;
  -- No number in the payload: domain_events outlive the profile's own data.
  perform public.emit_event(
    'account.phone_verified', 'profile', new.id, null, jsonb_build_object('method', 'whatsapp'), v_actor, null
  );
  return new;
end;
$$;
revoke execute on function public.handle_phone_confirmed() from public, anon, authenticated;

create trigger on_auth_user_phone_confirmed
  after update of phone, phone_confirmed_at on auth.users
  for each row
  when (
    new.phone_confirmed_at is not null
    and (old.phone is distinct from new.phone or old.phone_confirmed_at is distinct from new.phone_confirmed_at)
  )
  execute function public.handle_phone_confirmed();

-- The profile's number changed without a code (PATCH /api/me, kept for deployed clients, clears phone_verified_at):
-- the number Supabase Auth confirmed before is no longer theirs to sign in with by code, so it goes too. A number
-- proved by its code arrives through handle_phone_confirmed with phone_verified_at set, and is left alone.
create function public.forget_unproved_auth_phone()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- SKIP LOCKED: Supabase Auth holds this row only while it confirms a new number, and that confirmation then locks
  -- this profile (handle_phone_confirmed). Waiting here would close the circle into a deadlock; that new number
  -- replaces the old one anyway.
  update auth.users
     set phone = null, phone_confirmed_at = null, phone_change = ''
   where id in (select id from auth.users where id = new.id for update skip locked)
     and phone is not null
     and phone <> regexp_replace(coalesce(new.phone, ''), '[^0-9]', '', 'g');
  return new;
end;
$$;
revoke execute on function public.forget_unproved_auth_phone() from public, anon, authenticated;

create trigger profiles_forget_unproved_auth_phone
  after update of phone on public.profiles
  for each row
  when (old.phone is distinct from new.phone and new.phone_verified_at is null)
  execute function public.forget_unproved_auth_phone();

-- P15 part 08: while on, an account whose phone is not proved may not place an order (403 VERIFICATION_REQUIRED with
-- details.phone). Admins are exempt. Turn on once Meta's authentication template is approved in that environment.
insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'verify_phone_to_order',
  'Asks for a phone proved by a WhatsApp code before an order is placed (P15 part 08). Turn on once the platform number and its authentication template are live.',
  false,
  false
);

-- Takeover defense (P15 part 05) with phone sign-in on: a squatter who registered someone else's address may also have
-- proved their own number on the account, and a confirmed number now signs in by code. When Google proves the address,
-- that number is removed with the password (and the profile's phone is no longer counted as proved).
create or replace function public.handle_google_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor jsonb := jsonb_build_object('type', 'USER', 'id', new.user_id);
begin
  if lower(coalesce(new.identity_data ->> 'email_verified', '')) <> 'true' then
    return new;
  end if;
  perform set_config('app.actor', v_actor::text, true);

  update public.profiles
     set email_verified_at = now()
   where id = new.user_id
     and email_verified_at is null
     and lower(email) = lower(new.identity_data ->> 'email');
  if not found then
    return new;
  end if;
  perform public.emit_event(
    'account.email_verified', 'profile', new.user_id, null, jsonb_build_object('method', 'google'), v_actor, null
  );

  if exists (select 1 from auth.identities where user_id = new.user_id and provider = 'email') then
    -- Every way in the squatter set up goes: the password, and (since phone sign-in, P15 part 07) a number they proved.
    update auth.users
       set encrypted_password = null, phone = null, phone_confirmed_at = null, phone_change = ''
     where id = new.user_id;
    update public.profiles set phone_verified_at = null where id = new.user_id;
    delete from auth.sessions where user_id = new.user_id;
    perform public.emit_event('account.secured', 'profile', new.user_id, null, '{}'::jsonb, v_actor, null);
  end if;
  return new;
end;
$$;
