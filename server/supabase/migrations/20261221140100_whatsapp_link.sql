-- P7-B.3a, PR 20: linking a WhatsApp chat to an account, and consent. A chat is linked only by a code the signed-in
-- customer was given (POST /api/me/whatsapp/link-code) and sent from that chat: a number that merely equals a
-- profile's phone links nothing. All the cafés' numbers sit in one business account, so the sender's id is the same
-- whichever café they write to, and one link covers every café.

alter table public.profiles
  -- The linked chat: Meta's business-scoped user id, or the WhatsApp number when Meta sent none.
  add column whatsapp_id text unique check (char_length(whatsapp_id) <= 160),
  -- When the phone number was shown to be the customer's (a linked chat from it; P15's code later). Shared with P15.
  add column phone_verified_at timestamptz,
  -- Consent to order updates on WhatsApp; null is off. Set by linking, cleared by STOP or the Profile switch.
  add column whatsapp_opt_in_at timestamptz;

-- One live code per account: a new one replaces the last. Only the code's SHA-256 is stored.
create table public.whatsapp_link_codes (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  code_hash text not null unique check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.whatsapp_link_codes enable row level security;
revoke all on table public.whatsapp_link_codes from anon, authenticated;
grant select, insert, update, delete on table public.whatsapp_link_codes to service_role;

-- Links the chat to the code's account, under the code's lock: records the opt-in, marks the phone verified when the
-- chat's number is the profile's, the profile is not an ADMIN's (P15: an admin never verifies) and no other
-- (non-admin) account holds it verified, and emits whatsapp.linked (nothing personal in the payload). Answers
-- 'LINKED', 'INVALID' (no such code, used or expired: one answer for all three) or 'TAKEN' (the chat is another
-- account's). The chat is known by two keys: `p_wa_id` (Meta's business-scoped id when it sent one, else the number)
-- and `p_sender_phone` (digits only, when Meta sent it); a chat linked under either one is the same chat. A profile's
-- phone matches only when it is written with its country code ('+') and its digits equal the chat's number: a number
-- without one is not compared (a suffix would match a different number in another country). A deleted account is
-- 'INVALID'. Locks: the sender first (two LINKs from one chat, under its two keys, run one at a time), then the
-- profile before the code, the order delete_own_account takes them in.
create function public.link_whatsapp(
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
  v_phone text;
  v_actor jsonb;
  v_user uuid;
  v_deleted timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('link_whatsapp:' || coalesce(p_sender_phone, p_wa_id)));
  select user_id into v_user from public.whatsapp_link_codes where code_hash = p_code_hash;
  if found then
    -- Locked, so a phone edit in flight finishes first and the comparison below uses the number it left; a deletion
    -- in flight finishes first too, and is seen.
    -- Null unless written with its country code: only then is it a whole number to compare.
    select case when phone like '+%' then regexp_replace(phone, '[^0-9]', '', 'g') end, deleted_at
      into v_phone, v_deleted
      from public.profiles where id = v_user for update;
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
           whatsapp_opt_in_at = p_now,
           phone_verified_at = case
             when p_sender_phone = v_phone and role <> 'ADMIN'
                  -- A verified number belongs to one account (P15); an admin's number never counts against it.
                  and not exists (
                    select 1 from public.profiles o
                     where o.id <> v_code.user_id and o.phone_verified_at is not null and o.role <> 'ADMIN'
                       and o.phone like '+%' and regexp_replace(o.phone, '[^0-9]', '', 'g') = p_sender_phone)
               then coalesce(phone_verified_at, p_now)
             else phone_verified_at
           end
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

-- Account deletion (delete_own_account sets deleted_at; auth's deletion is soft, so no cascade runs): the chat, its
-- consent, the verified phone and any live link code go with the account, so the chat is free for a new account and
-- an old code links nothing. link_whatsapp also refuses a deleted account under the same profile lock.
create function public.forget_whatsapp_on_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.whatsapp_id := null;
  new.whatsapp_opt_in_at := null;
  new.phone_verified_at := null;
  delete from public.whatsapp_link_codes where user_id = new.id;
  return new;
end;
$$;

revoke execute on function public.forget_whatsapp_on_delete() from public, anon, authenticated;

create trigger profiles_forget_whatsapp
  before update of deleted_at on public.profiles
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function public.forget_whatsapp_on_delete();
