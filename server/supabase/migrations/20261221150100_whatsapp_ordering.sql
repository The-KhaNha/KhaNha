-- P7-B.3c, PR 25: an order in the chat. The bot reads the menu the website serves (no Meta catalogue) and keeps the
-- chat's cart: items and quantities only, never a price (the website prices it at "Review and pay", PR 26).

alter table public.whatsapp_chats
  -- [{ "itemId": uuid, "quantity": int }], at most max_lines_per_order lines (domain/whatsappBot.ts keeps the bound).
  add column cart jsonb not null default '[]'::jsonb
    check (jsonb_typeof(cart) = 'array' and jsonb_array_length(cart) <= 100);

-- Off: PR 26 turns it on with the handoff that lets "Review and pay" carry the cart to the website.
insert into public.feature_flags (key, description, enabled, client_visible)
values (
  'whatsapp_ordering',
  'Ordering inside the WhatsApp chat by list messages, paid on the website (P7-B.3c).',
  false,
  true
);
