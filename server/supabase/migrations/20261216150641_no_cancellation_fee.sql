-- P7-B PR 05 (P7-B.7): no cancellation fees. A customer's cancellation is refused or refunds everything
-- (docs/PAYMENTS.md "Cancellation policies"). The setting stays, so a fee can return without a migration.

alter table public.site_settings alter column max_cancellation_fee_percent set default 0;
update public.site_settings set max_cancellation_fee_percent = 0 where max_cancellation_fee_percent <> 0;

-- STANDARD kept half after its two free minutes. Under a maximum of 0 a saved copy would read as a full refund at any
-- time before preparing, so each store on it gets a new version with the template's new rules, through the writer
-- (audited, announced). Rules and summary are domain/cancellation.ts templateRules('STANDARD') and summarise() of it;
-- cancellation-policy.test.ts holds the two equal. An order already placed keeps its own snapshot.
do $$
declare
  v_store uuid;
begin
  for v_store in
    select store_id from public.cancellation_policies where is_active and template = 'STANDARD' order by store_id
  loop
    -- A save that finished since the loop read this store wins: look again under the writer's own lock.
    perform 1 from public.stores where id = v_store for no key update;
    continue when not exists (
      select 1 from public.cancellation_policies where store_id = v_store and is_active and template = 'STANDARD'
    );
    perform public.set_cancellation_policy(
      v_store,
      'STANDARD',
      '[
        {"stage": "AWAITING_ACCEPTANCE", "customerMayCancel": true, "refundPercent": 100},
        {"stage": "PLACED", "customerMayCancel": true, "refundPercent": 100, "withinMinutesOfPayment": 2},
        {"stage": "PLACED", "customerMayCancel": false, "refundPercent": 0},
        {"stage": "PREPARING", "customerMayCancel": false, "refundPercent": 0},
        {"stage": "READY", "customerMayCancel": false, "refundPercent": 0}
      ]'::jsonb,
      'Before preparing starts: a full refund within 2 minutes of paying, then no cancellation.'
    );
  end loop;
end;
$$;
