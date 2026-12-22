-- P15 PR 3 (parts 07 and 08): the phone is proved by Supabase Auth's own code (updateUser({ phone }), then verifyOtp
-- type phone_change), which its Send SMS hook asks the API to deliver on WhatsApp (POST /api/webhooks/auth-sms). A
-- confirmed number is copied to the profile here, in Supabase Auth's own transaction, so nothing depends on the browser
-- finishing. Numbers are stored with their country code: a bare 10-digit one is an Indian number.

-- A bare 10-digit number gets +91 (the user, 22 December 2026); anything else keeps its shape, as before.
create or replace function public.profile_phone(p_phone text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when regexp_replace(btrim(p_phone), '[[:space:]()-]', '', 'g') ~ '^[0-9]{10}$'
      then '+91' || regexp_replace(btrim(p_phone), '[[:space:]()-]', '', 'g')
    when regexp_replace(btrim(p_phone), '[[:space:]()-]', '', 'g') ~ '^\+?[0-9]{10,15}$'
      then regexp_replace(btrim(p_phone), '[[:space:]()-]', '', 'g')
  end;
$$;

-- The profiles' numbers saved before the country code was asked for. An order keeps the number as it was typed.
update public.profiles
   set phone = '+91' || phone
 where phone ~ '^[0-9]{10}$';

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

-- P15 part 08: while on, an account whose phone is not proved may not place an order (403 VERIFICATION_REQUIRED with
-- details.phone). Admins are exempt. Turn on once Meta's authentication template is approved in that environment.
insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'verify_phone_to_order',
  'Asks for a phone proved by a WhatsApp code before an order is placed (P15 part 08). Turn on once the platform number and its authentication template are live.',
  false,
  false
);
