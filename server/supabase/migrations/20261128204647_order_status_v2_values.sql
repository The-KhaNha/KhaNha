-- P5 PR 02: the order states of the payment lifecycle (docs/ARCHITECTURE.md "Order lifecycle").
-- PENDING_PAYMENT: checked out, stock held, not paid yet. AWAITING_ACCEPTANCE: paid, the store must accept.
-- REJECTED: refused by the store or never accepted in time, refunded. EXPIRED: ready but not collected within the
-- pickup window. ABANDONED: let go unpaid (cancelled, the payment failed for good, or the hold ran out).
--
-- On its own because Postgres will not use a new enum value inside the transaction that adds it: nothing below or
-- in this file may write or compare one. Nothing writes them yet; later P5 PRs do, each in a later migration.
-- Enum values cannot be dropped, so this has no down step.
alter type public.order_status add value if not exists 'PENDING_PAYMENT';
alter type public.order_status add value if not exists 'AWAITING_ACCEPTANCE';
alter type public.order_status add value if not exists 'REJECTED';
alter type public.order_status add value if not exists 'EXPIRED';
alter type public.order_status add value if not exists 'ABANDONED';
