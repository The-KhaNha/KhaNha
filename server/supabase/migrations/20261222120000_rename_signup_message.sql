-- The product is KhaNha (the rename PR): the sign-up hook's refusal is shown to people, so it says the new name. The
-- body is 20261221130000_email_verification.sql's with only the message changed; create or replace keeps its grants.
create or replace function public.hook_before_user_created(event jsonb)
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
    'message', 'Sign up on the KhaNha website, or continue with Google.'
  ));
end;
$$;
