-- Security scan F12 (23 December 2026): a link no longer proves the phone. link_whatsapp marked the profile's phone
-- verified when the chat's number equalled it, but the message runs from the phone to a code the account holder chose:
-- it shows that the phone's owner sent some code, not that they own the account. Anyone could set their profile phone to
-- someone else's number, get them to send the pre-filled LINK message, and hold that number as proved (refused to its
-- owner from then on). A phone is proved only by a code sent to it (Supabase Auth's phone change, P15 part 07). The
-- function as in 20261221140100_whatsapp_link.sql otherwise.
create or replace function public.link_whatsapp(
  p_code_hash text,
  p_wa_id text,
  p_sender_phone text,
  p_now timestamptz default now(),
  p_request_id text default null
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_code public.whatsapp_link_codes;
  v_actor jsonb;
  v_user uuid;
  v_deleted timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('link_whatsapp:' || coalesce(p_sender_phone, p_wa_id)));
  select user_id into v_user from public.whatsapp_link_codes where code_hash = p_code_hash;
  if found then
    -- Locked, so a deletion in flight finishes first and is seen.
    select deleted_at into v_deleted from public.profiles where id = v_user for update;
  end if;
  select * into v_code from public.whatsapp_link_codes where code_hash = p_code_hash for update;
  if found and v_code.used_at is not null then
    -- A redelivered job: the link committed before the message was marked handled. Same chat, same answer.
    return case
      when exists (select 1 from public.profiles
                    where id = v_code.user_id and whatsapp_id in (p_wa_id, p_sender_phone)) then 'LINKED'
      else 'INVALID'
    end;
  end if;
  if not found or v_code.expires_at <= p_now or v_deleted is not null then
    return 'INVALID';
  end if;
  if exists (select 1 from public.profiles
              where whatsapp_id in (p_wa_id, p_sender_phone) and id <> v_code.user_id) then
    return 'TAKEN';
  end if;

  v_actor := jsonb_build_object('type', 'USER', 'id', v_code.user_id);
  perform set_config('app.actor', v_actor::text, true);
  perform set_config('app.request_id', coalesce(p_request_id, ''), true);

  begin
    update public.profiles
       set whatsapp_id = p_wa_id,
           whatsapp_opt_in_at = p_now
     where id = v_code.user_id;
  exception when unique_violation then
    -- Another account linked this chat in a transaction that committed after the check above.
    return 'TAKEN';
  end;
  update public.whatsapp_link_codes set used_at = p_now where user_id = v_code.user_id;

  perform public.emit_event('whatsapp.linked', 'profile', v_code.user_id, null, '{}'::jsonb, v_actor, p_request_id);
  return 'LINKED';
end;
$$;

revoke execute on function public.link_whatsapp(text, text, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.link_whatsapp(text, text, text, timestamptz, text) to service_role;
