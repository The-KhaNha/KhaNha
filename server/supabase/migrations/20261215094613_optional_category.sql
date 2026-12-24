-- P7-B.1: a menu category is optional. An item without one is shown last, in one group; an order line copies the
-- item's category as it is (null stays null). A blank string is never a second kind of "none": the check refuses it
-- (the API refused it already, so no existing row can break the constraint).
--
-- No SQL function changes: push_template_items already compares with `is distinct from`, create_checkout and the
-- template copies move the value as it is, and set_menu_availability takes a named category only (it refuses a call
-- with neither a list nor a category), so its `=` never meets a null.
alter table public.menu_items
  alter column category drop not null,
  add constraint menu_items_category_not_blank check (category is null or btrim(category) <> '');

alter table public.order_items
  alter column category drop not null,
  add constraint order_items_category_not_blank check (category is null or btrim(category) <> '');
