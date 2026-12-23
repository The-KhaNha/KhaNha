-- Security scan F14 (23 December 2026): the idle sign-out (SESSION_IDLE_DAYS) ran only when the API saw the session
-- (touch_session in requireAuth), and hosted Supabase Free has no inactivity timeout of its own. A refresh token taken
-- from a device left idle still worked against Supabase Auth, and the access token it gave could change the account's
-- phone without the API ever seeing it. Once a day (pg_cron emits sessions.sweep_due to q_accounts, and the worker calls
-- end_idle_sessions with SESSION_IDLE_DAYS) every session idle past the window ends: one the API saw, by its last
-- request; one it never saw, by when it began (the app asks the API at once after a sign-in). A refresh never counts:
-- whoever holds a stolen refresh token could otherwise keep it alive for good. Its refresh tokens go with it
-- (auth.refresh_tokens cascades).
create function public.end_idle_sessions(p_idle interval, p_now timestamptz default now())
returns integer
language sql
security definer
set search_path = ''
as $$
  with ended as (
    delete from auth.sessions s
     where coalesce(
             (select a.last_seen_at from public.session_activity a where a.session_id = s.id),
             s.created_at
           ) < p_now - p_idle
    returning 1
  )
  select count(*)::integer from ended;
$$;
revoke execute on function public.end_idle_sessions(interval, timestamptz) from public, anon, authenticated;
grant execute on function public.end_idle_sessions(interval, timestamptz) to service_role;

insert into public.event_subscriptions (event_type, queue_name) values ('sessions.sweep_due', 'q_accounts');

-- 21:37 UTC is 03:07 IST, after purge-session-activity and the purges that follow it. pg_cron runs it as the
-- migration's role. Gated on a worker that handles it (docs/JOBS.md "Deployment readiness"): an older worker would take
-- the event as an unknown account event and drop it (review of PR 347).
select cron.schedule(
  'end-idle-sessions',
  '37 21 * * *',
  $$select public.emit_event('sessions.sweep_due', 'session', gen_random_uuid(), null, '{}'::jsonb, '{"type": "SCHEDULER"}'::jsonb, null) where public.processes_handle(array['worker:sessions.sweep_due'])$$
);
