-- /break, 23 December 2026 (advisory): a reclaim (the owner proving the inbox through Google or Forgot password) left
-- the profile's contact number as the squatter typed it, so the owner's order updates could go to a stranger's phone.
-- The number was never proved, like everything else this function forgets. As in 20261223110000_break_fixes.sql,
-- plus `phone = null` on the profile.
create or replace function public.forget_unproved_ways_in(p_user_id uuid)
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
     set phone = null, phone_verified_at = null, whatsapp_id = null, whatsapp_opt_in_at = null,
         sessions_revoked_at = now()
   where id = p_user_id;
  delete from public.whatsapp_link_codes where user_id = p_user_id;
  delete from public.push_subscriptions where user_id = p_user_id;
  delete from auth.mfa_factors f
   where f.user_id = p_user_id
     and not exists (select 1 from public.profiles p where p.id = p_user_id and p.role = 'ADMIN');
  delete from auth.sessions where user_id = p_user_id;
end;
$$;
