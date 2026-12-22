-- The nightly settlement match catches up a night it missed (review of #333). A tick that never ran (a release's fence
-- cleared the reconciler's beat at 03:37 IST, or the host was down) left its day unmatched for good: each night asked
-- only for yesterday. Each night now also asks again for each of the three days before yesterday that has no run yet;
-- reconcileSettlement skips a day already recorded for its provider before asking the provider anything, and
-- record_settlement's one run per provider and day makes a repeat change nothing.
create or replace function public.emit_recon_settlement(p_now timestamptz default now())
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_yesterday date := (p_now at time zone 'Asia/Kolkata')::date - 1;
  v_day date;
begin
  for v_day in
    select d::date
      from generate_series(v_yesterday - 3, v_yesterday - 1, interval '1 day') as d
     where not exists (select 1 from public.recon_runs r where r.day = d::date)
     order by d
  loop
    perform public.emit_event(
      'recon.settlement', 'recon', gen_random_uuid(), null,
      jsonb_build_object('day', v_day::text), '{"type": "SCHEDULER"}'::jsonb, null
    );
  end loop;
  -- Yesterday's, whose id the caller gets as before.
  return public.emit_event(
    'recon.settlement', 'recon', gen_random_uuid(), null,
    jsonb_build_object('day', v_yesterday::text), '{"type": "SCHEDULER"}'::jsonb, null
  );
end;
$$;
