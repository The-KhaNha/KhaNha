-- P15 parts 03, 04 and 06: a proved email. auth.users decides who may sign in (every account is created confirmed,
-- so a password sign-in works before any proof); profiles.email_verified_at records that the person proved the inbox
-- (an emailed code, an email-change code, or Google), and is what ordering may require (flag verify_email_to_order).
-- Null for every existing row: nobody has proved one yet.

alter table public.profiles add column email_verified_at timestamptz;

-- POST /api/me/email/verified, after the API checked the token's proof (a fresh emailed code) and that it names this
-- address. Sets the column once and emits account.email_verified; a repeat, or an address that is no longer the
-- profile's (changed meanwhile), changes nothing and returns false. No address in the payload: domain_events is kept for
-- years.
create function public.mark_email_verified(
  p_user_id uuid,
  p_email text,
  p_method text,
  p_actor jsonb,
  p_request_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform set_config('app.actor', coalesce(p_actor::text, ''), true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  update public.profiles
     set email_verified_at = now()
   where id = p_user_id
     and email_verified_at is null
     and lower(email) = lower(p_email)
  returning id into v_id;
  if v_id is null then
    return false;
  end if;

  perform public.emit_event(
    'account.email_verified', 'profile', v_id, null,
    jsonb_build_object('method', p_method), p_actor, p_request_id
  );
  return true;
end;
$$;

revoke execute on function public.mark_email_verified(uuid, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.mark_email_verified(uuid, text, text, jsonb, text) to service_role;

-- P15 part 05: Google proving the address, in the same transaction as Supabase Auth adding the Google identity (a new
-- account's, or one linked to an existing account with the same address), so nothing depends on the browser finishing
-- the sign-in. Google's own email_verified must be true and the address must be the profile's.
--
-- Takeover defense: anyone could have registered someone else's address with a password. When Google proves an address
-- never verified on an account that holds a password (Supabase's `email` identity), the password is cleared and every
-- session ended; the Google session is issued after this row, so it stays. The owner sets a password through forgot
-- password if they want one. account.secured is emitted with it.
create function public.handle_google_identity()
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
    update auth.users set encrypted_password = null where id = new.user_id;
    delete from auth.sessions where user_id = new.user_id;
    perform public.emit_event('account.secured', 'profile', new.user_id, null, '{}'::jsonb, v_actor, null);
  end if;
  return new;
end;
$$;

revoke execute on function public.handle_google_identity() from public, anon, authenticated;

create trigger on_auth_identity_google
  after insert on auth.identities
  for each row
  when (new.provider = 'google')
  execute function public.handle_google_identity();

-- Supabase Auth writes the new address only once the change is confirmed: with double_confirm_changes, by the codes
-- sent to both the old and the new inbox. That proves the new inbox, so the profile takes it as verified; any other
-- way of setting it leaves the address unverified. The person
-- made the change, so they are the actor. No address in the event: domain_events is kept for years.
create or replace function public.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor jsonb := jsonb_build_object('type', 'USER', 'id', new.id);
begin
  perform set_config('app.actor', v_actor::text, true);
  -- Proved only when this completes the pending change the codes confirmed (old.email_change). An address set any other
  -- way (an admin, or a project that applies changes without asking) moves, but is not verified.
  update public.profiles
     set email = new.email,
         email_verified_at = case when old.email_change = new.email then now() end
   where id = new.id;
  if found then
    perform public.emit_event('account.email_changed', 'profile', new.id, null, '{}'::jsonb, v_actor, null);
  end if;
  return new;
end;
$$;

-- P15 part 06: ordering needs a proved email while this is on. Turned on per environment once SES sends there and a
-- client that handles VERIFICATION_REQUIRED is live (docs/CONFIGURATION.md).
insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'verify_email_to_order',
  'Placing an order needs a verified email (P15 part 06). Turn on only where SES sends and the client handles VERIFICATION_REQUIRED.',
  false,
  false
);

-- P15 part 05: Supabase Auth's before_user_created hook. Sign-up must be open ([auth] enable_signup) for Google to make
-- an account, which would also open sign-up by email, phone and magic link to anyone with the publishable key. This
-- refuses every new user but Google's. POST /api/auth/register is unaffected: auth.admin.createUser runs no hook.
create function public.hook_before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if event -> 'user' -> 'app_metadata' ->> 'provider' = 'google' then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'Sign up on the Food Pickup website, or continue with Google.'
  ));
end;
$$;

revoke execute on function public.hook_before_user_created(jsonb) from public, anon, authenticated;
grant execute on function public.hook_before_user_created(jsonb) to supabase_auth_admin;

-- P15 part 05: shows "Continue with Google" where the hosted project has the Google provider set up (the CLI refuses
-- to start with it on and no client id, so it is off locally).
insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'google_sign_in',
  'Shows "Continue with Google" on sign-in and sign-up (P15 part 05). Turn on once the Google provider is configured in that Supabase project.',
  false,
  true
);
