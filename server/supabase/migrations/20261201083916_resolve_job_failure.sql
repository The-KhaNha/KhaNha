-- Closes a dead letter (P8 PR 08b): the answer the dead-letter alarm points at (docs/JOBS.md). With p_replay the
-- message goes back to its queue first, in the same transaction, so a replayed row is never left open and a closed
-- row is never replayed. Returns whether it closed the row: false for one already closed, which changes nothing, so
-- running it twice never sends the message twice. p_resolved_by is the operator's profile id, when they give it.
create function public.resolve_job_failure(p_id bigint, p_replay boolean, p_resolved_by uuid default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_failure public.job_failures;
begin
  -- The row lock makes two concurrent calls take turns: the second finds the row closed.
  select * into v_failure from public.job_failures where id = p_id for update;
  if not found then
    raise exception using message = 'NOT_FOUND', detail = jsonb_build_object('job_failure_id', p_id)::text;
  end if;
  if v_failure.resolved_at is not null then
    return false;
  end if;
  if p_replay then
    perform pgmq.send(v_failure.queue_name, v_failure.message);
  end if;
  update public.job_failures set resolved_at = clock_timestamp(), resolved_by = p_resolved_by where id = p_id;
  return true;
end;
$$;

revoke execute on function public.resolve_job_failure(bigint, boolean, uuid) from public, anon, authenticated;
grant execute on function public.resolve_job_failure(bigint, boolean, uuid) to service_role;
