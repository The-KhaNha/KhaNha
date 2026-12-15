-- P7-B.1, revised (the user, 15 December 2026): an item saved without a category goes in the real category "Others"
-- rather than having none. 20261215094613_optional_category made the column nullable; this fills the nulls and makes
-- it required again, so "Others" is an ordinary category: its own chip, placed by its first item, renamable, and
-- reachable by "sold out: all of a category". The API sends "Others" itself (OTHERS_CATEGORY in
-- server/src/schemas/menuItem.schema.ts); the default here covers any other writer, and a test keeps the two equal.
-- The `_not_blank` checks stay: a blank string is still not a category.
-- Order lines are rewritten too, on purpose: the only nulls are lines placed on staging while PR 01 was live (it never
-- reached production), and "Others" is what those items are now called, so the snapshot keeps one meaning.
update public.menu_items set category = 'Others' where category is null;
update public.order_items set category = 'Others' where category is null;

alter table public.menu_items
  alter column category set default 'Others',
  alter column category set not null;

alter table public.order_items
  alter column category set not null;
