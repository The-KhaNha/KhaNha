-- The Standard cancellation policy's free time after paying, set by an admin (docs/PAYMENTS.md "Cancellation
-- policies"). It was a fixed 2 minutes; 1 from now on. Bounds: server/src/schemas/admin.schema.ts.
alter table public.site_settings
  add column standard_cancel_minutes integer not null default 1
    check (standard_cancel_minutes between 1 and 60);
