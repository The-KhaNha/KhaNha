-- P7-B PR 04b: an admin now reads these on the Feature switches screen, so each says what customers or staff get and
-- what stops when it is off. A new flag's migration writes its description the same way.
-- `updated_at` stays as it is: the screen shows it as when the switch was last flipped, and this flips nothing.
alter table public.feature_flags disable trigger feature_flags_set_updated_at;

update public.feature_flags set description =
  'Customers choose options on a dish, such as size, milk or add-ons. When off, dishes are sold without options.'
 where key = 'modifiers';
update public.feature_flags set description =
  'Staff check the customer''s QR or 6-digit code before handing an order over. When off, they hand it over by its number alone.'
 where key = 'pickup_qr';
update public.feature_flags set description =
  'Customers and staff who asked for it get order updates on their phone, even with the app closed. When off, updates show only inside the app.'
 where key = 'notifications_push';

alter table public.feature_flags enable trigger feature_flags_set_updated_at;
