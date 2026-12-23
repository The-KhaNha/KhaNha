-- Security scan F15 (23 December 2026): stores_audit watches what the profile editor changes, and the editor also sets
-- the cover photo (PATCH /api/stores/:storeId/profile, imageUploadId). A swapped or removed photo left no audit row
-- naming who did it. The trigger as in 20261112173552_store_publish.sql, with image_url.
drop trigger stores_audit on public.stores;
create trigger stores_audit
  after update of name, slug, status, is_open, area, address_line, contact_phone, timezone, accepting_orders,
    paused_until, pause_reason, tagline, description, image_url on public.stores
  for each row execute function public.audit_row_change(
    'store.changed', 'name', 'slug', 'status', 'is_open', 'area', 'address_line', 'contact_phone', 'timezone',
    'accepting_orders', 'paused_until', 'pause_reason', 'tagline', 'description', 'image_url'
  );
