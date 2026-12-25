-- Every flag's description in plain words for the admin's Feature switches: what people get while it is on, what stops
-- when it is off, and when it is safe to turn on. No phase numbers or error codes: the reader may not be a developer.
-- A new flag's migration writes its description the same way.
-- `updated_at` stays as it is: the screen shows it as when the switch was last flipped, and this flips nothing.
alter table public.feature_flags disable trigger feature_flags_set_updated_at;

update public.feature_flags set description =
  'Customers can choose options on a dish, such as size, milk or extra toppings. When off, every dish is sold as it is, with no choices.'
 where key = 'modifiers';
update public.feature_flags set description =
  'Before handing an order over, staff scan the customer''s QR code or check their 6-digit code, so the right person gets it. When off, staff go by the order number alone.'
 where key = 'pickup_qr';
update public.feature_flags set description =
  'People who allowed it get a message on their phone when their order changes, even with the app closed. When off, they see updates only while the app is open.'
 where key = 'notifications_push';
update public.feature_flags set description =
  'Cafés can offer food to order in advance for a set pickup time, such as tomorrow''s lunch. When off, customers cannot see or place these pre-orders.'
 where key = 'order_windows';
update public.feature_flags set description =
  'Kept for later: it will choose which cafés may take real payments. Turning it on or off changes nothing yet.'
 where key = 'real_payments';
update public.feature_flags set description =
  'After paying, an order can wait for the café to accept it before cooking starts, so a café can turn down what it cannot make (each café chooses which orders wait). When off, every paid order goes straight to the kitchen.'
 where key = 'acceptance_flow';
update public.feature_flags set description =
  'Customers can cancel their own order, within the café''s cancellation rules. When off, they can still cancel an order the café has not accepted yet, or one the café did not deliver as promised.'
 where key = 'cancellation_by_customer';
update public.feature_flags set description =
  'Shows the banner at the top of each café''s menu (the café''s own messages and automatic ones such as "New on the menu") and the platform''s notices on the list of cafés. When off, no banner or notice shows.'
 where key = 'announcements';
update public.feature_flags set description =
  'Customers must confirm their email address with a code before they can order. Turn on only once emails are being delivered, or new customers could not order.'
 where key = 'verify_email_to_order';
update public.feature_flags set description =
  'Shows a "Continue with Google" button on the sign-in and sign-up pages. Turn on only after Google sign-in has been set up for this site, or the button will not work.'
 where key = 'google_sign_in';
update public.feature_flags set description =
  'Customers who linked their WhatsApp get order updates there, from the café''s own WhatsApp number. Each message costs money and counts against the monthly limit in Site settings. When off, none are sent.'
 where key = 'notifications_whatsapp';
update public.feature_flags set description =
  'Customers can message a café on WhatsApp: an automatic assistant answers, and messages for the café reach its staff. When off, neither happens, but linking a chat for order updates, or asking to stop them, still gets a reply.'
 where key = 'whatsapp_chat';
update public.feature_flags set description =
  'Customers can order inside the WhatsApp chat by picking items from a list, then pay on the website. When off, the chat cannot take orders.'
 where key = 'whatsapp_ordering';
update public.feature_flags set description =
  'Customers must confirm their phone number with a code sent on WhatsApp before they can order. Turn on only once those code messages are being delivered, or new customers could not order.'
 where key = 'verify_phone_to_order';

alter table public.feature_flags enable trigger feature_flags_set_updated_at;
