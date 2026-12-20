-- P7-B PR 05 (P7-B.7): no cancellation fees. A customer's cancellation is refused or refunds everything
-- (docs/PAYMENTS.md "Cancellation policies"). The setting stays, so a fee can return without a migration.

alter table public.site_settings alter column max_cancellation_fee_percent set default 0;
update public.site_settings set max_cancellation_fee_percent = 0 where max_cancellation_fee_percent <> 0;

-- No saved policy is rewritten: a named template's rules come from domain/cancellation.ts on every read, not from the
-- store's row, so every store on STANDARD drops its 50% with the new API. An order keeps its own snapshot.
