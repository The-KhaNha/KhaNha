-- The nightly settlement match catches up a night it missed (review of #333). A tick that never ran (a release's fence
-- cleared the reconciler's beat at 03:37 IST, or the host was down) left its day unmatched for good: each night asked
-- only for yesterday. Each night now also asks again for the three days before yesterday, whatever runs exist: the
-- reconciler, which knows its provider, skips a day already matched for that provider with one read
-- (reconcileSettlement), so a staging switch of provider still gets its own run of a day the old provider matched.
-- A one-day replay by hand passes p_catch_up => false, so it queues only the day it names (docs/PAYMENTS.md).
-- record_settlement's one run per provider and day makes any repeat change nothing.
drop function public.emit_recon_settlement(timestamptz);

create function public.emit_recon_settlement(
  p_now timestamptz default now(),
  p_catch_up boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yesterday date := (p_now at time zone 'Asia/Kolkata')::date - 1;
  v_day date;
begin
  if p_catch_up then
    for v_day in
      select d::date from generate_series(v_yesterday - 3, v_yesterday - 1, interval '1 day') as d order by d
    loop
      perform public.emit_event(
        'recon.settlement', 'recon', gen_random_uuid(), null,
        jsonb_build_object('day', v_day::text), '{"type": "SCHEDULER"}'::jsonb, null
      );
    end loop;
  end if;
  -- Yesterday's, whose id the caller gets as before.
  return public.emit_event(
    'recon.settlement', 'recon', gen_random_uuid(), null,
    jsonb_build_object('day', v_yesterday::text), '{"type": "SCHEDULER"}'::jsonb, null
  );
end;
$$;

revoke execute on function public.emit_recon_settlement(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.emit_recon_settlement(timestamptz, boolean) to service_role;
