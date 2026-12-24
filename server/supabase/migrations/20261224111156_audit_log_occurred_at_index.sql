-- The admin console's Audit log filters by date (GET /api/admin/audit `from`/`to` on occurred_at). Without this index a
-- date filter with no other filter scanned the whole table (89 ms on 21k local rows, growing with every audited write).
-- The 13-month retention purge (P9.5) deletes by occurred_at and needs the same index. Filters with an entity, actor or
-- store keep using their (…, id desc) indexes, which return one page in id order.
create index audit_log_occurred_at_idx on public.audit_log (occurred_at);
