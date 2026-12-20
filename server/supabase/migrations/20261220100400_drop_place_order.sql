-- The simulated order route retires (P5 PR 13, P5.3): POST /api/orders is gone, and with it the one caller of
-- place_order, which placed an order as paid with no payment. Every order now goes checkout → pay → confirm_payment.
-- A guard (test/unit/retired-routes.safe.test.ts) fails if any source file names it again.
-- Its last signature (20261216174512_place_order_policy_snapshot.sql), with the policy snapshot.
drop function public.place_order(
  uuid, uuid, text, public.payment_status, jsonb, text, text, uuid, jsonb, text, boolean, integer, jsonb
);
