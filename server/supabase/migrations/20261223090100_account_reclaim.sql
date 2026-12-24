-- Security scan F1, F4, F23, F26 (23 December 2026). Anyone can register someone else's address with a password (POST
-- /api/auth/register creates it confirmed), then add their own ways in: a proved phone (a confirmed number signs in by
-- code), a linked WhatsApp chat (the bot acts as the account), push subscriptions (order updates reach their browser)
-- and an authenticator factor (Supabase Auth then refuses the owner's password reset and email change at aal1). When the
-- owner first proves the inbox, every one of them goes:
--   * by Google (handle_google_identity, P15 part 05): it already cleared the password, the phone and the sessions;
--   * by an emailed code that Supabase Auth spends (Forgot password, or a sign-in by email code): new here. Supabase Auth
--     clears auth.users.recovery_token when it accepts such a code (recovery and magic-link codes share that column), so
--     a trigger on that change runs in the same transaction, and the session it issues is created after the row.
-- Only the first proof does it (profiles.email_verified_at still null), as for Google: a person who registered with
-- their own address and proved a phone before the inbox proves the phone again once.

-- What a squatter could have set up on an account whose inbox nobody proved. An admin's authenticator stays: requireAdmin
-- needs it, and admins are made by an operator, not by sign-up.
create function public.forget_unproved_ways_in(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update auth.users
     set encrypted_password = null, phone = null, phone_confirmed_at = null, phone_change = ''
   where id = p_user_id;
  update public.profiles
     set phone_verified_at = null, whatsapp_id = null, whatsapp_opt_in_at = null
   where id = p_user_id;
  delete from public.whatsapp_link_codes where user_id = p_user_id;
  delete from public.push_subscriptions where user_id = p_user_id;
  delete from auth.mfa_factors f
   where f.user_id = p_user_id
     and not exists (select 1 from public.profiles p where p.id = p_user_id and p.role = 'ADMIN');
  delete from auth.sessions where user_id = p_user_id;
end;
$$;
revoke execute on function public.forget_unproved_ways_in(uuid) from public, anon, authenticated, service_role;

-- As in 20261222090000_phone_verification.sql, with the cleanup above in place of its own three statements.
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
    perform public.forget_unproved_ways_in(new.user_id);
    perform public.emit_event('account.secured', 'profile', new.user_id, null, '{}'::jsonb, v_actor, null);
  end if;
  return new;
end;
$$;

-- POST /api/me/email/verified checks its code by spending it with Supabase Auth too, which clears recovery_token the
-- same way. That person is already signed in and proving their own inbox, and mark_email_verified records it. While
-- the API's check runs it holds a row naming that very code: the hash Supabase Auth keeps for it (sha224 of the address
-- and the code, 'pkce_' first in the PKCE flow). The trigger below steps aside only when the token being spent is that
-- one, so a squatter's wrong code exempts nothing, and each check removes only its own row (review of PR 347).
create table public.email_code_checks (
  user_id uuid not null references public.profiles (id) on delete cascade,
  token_hash text not null,
  until timestamptz not null,
  primary key (user_id, token_hash)
);
alter table public.email_code_checks enable row level security;
revoke all on public.email_code_checks from public, anon, authenticated;

-- The hash from the address Supabase Auth holds, so it is the string it hashed. Returns it for the release.
create function public.hold_email_code_check(p_user_id uuid, p_code text, p_seconds integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash text;
begin
  select encode(sha224(convert_to(email || p_code, 'UTF8')), 'hex') into v_hash from auth.users where id = p_user_id;
  if v_hash is null then
    return null;
  end if;
  insert into public.email_code_checks (user_id, token_hash, until)
  values (p_user_id, v_hash, now() + make_interval(secs => p_seconds))
  on conflict (user_id, token_hash) do update set until = excluded.until;
  return v_hash;
end;
$$;
revoke execute on function public.hold_email_code_check(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.hold_email_code_check(uuid, text, integer) to service_role;

-- An emailed code proved the inbox (see the head of this file). The address must still be the profile's.
create function public.handle_inbox_code_proved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor jsonb := jsonb_build_object('type', 'USER', 'id', new.id);
begin
  if exists (
    select 1 from public.email_code_checks c
     where c.user_id = new.id and c.until > now() and old.recovery_token in (c.token_hash, 'pkce_' || c.token_hash)
  ) then
    return null;
  end if;
  perform set_config('app.actor', v_actor::text, true);
  update public.profiles
     set email_verified_at = now()
   where id = new.id
     and email_verified_at is null
     and deleted_at is null
     and lower(email) = lower(new.email);
  if not found then
    return null;
  end if;
  perform public.emit_event(
    'account.email_verified', 'profile', new.id, null, jsonb_build_object('method', 'otp'), v_actor, null
  );
  perform public.forget_unproved_ways_in(new.id);
  perform public.emit_event('account.secured', 'profile', new.id, null, '{}'::jsonb, v_actor, null);
  return null;
end;
$$;
revoke execute on function public.handle_inbox_code_proved() from public, anon, authenticated, service_role;

create trigger on_auth_user_inbox_code_proved
  after update of recovery_token on auth.users
  for each row
  -- A password change clears recovery_token too, in the same update that writes the new hash: a squatter who requested
  -- a reset and then changed the password while signed in would pass for the owner (review of PR 347, checked against
  -- the local Supabase Auth). Spending an emailed code leaves the hash alone.
  when (
    coalesce(old.recovery_token, '') <> ''
    and coalesce(new.recovery_token, '') = ''
    and old.encrypted_password is not distinct from new.encrypted_password
  )
  execute function public.handle_inbox_code_proved();
