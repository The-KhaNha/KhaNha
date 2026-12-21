-- Every store setting is audited (store_settings.changed). The trigger listed the settings it was last re-created with
-- (20261216131356_prep_group_minutes.sql), so the wait's eta_* settings (P6.1) and acceptance's (P5 PR 14) changed
-- unrecorded. test/api/store-settings.test.ts holds the trigger to every column the settings endpoint returns.
drop trigger stores_settings_audit on public.stores;
create trigger stores_settings_audit
  after update of max_quantity_per_item, low_stock_threshold, staff_order_list_limit, last_order_minutes_before_close,
    staff_can_edit_stock, prep_group_minutes, eta_base_minutes, eta_extra_item_minutes, eta_parallel_orders,
    eta_queue_minutes, eta_buffer_minutes, eta_max_minutes, acceptance_mode, acceptance_timeout_seconds,
    sla_buffer_minutes
  on public.stores
  for each row execute function public.audit_row_change(
    'store_settings.changed', 'max_quantity_per_item', 'low_stock_threshold', 'staff_order_list_limit',
    'last_order_minutes_before_close', 'staff_can_edit_stock', 'prep_group_minutes', 'eta_base_minutes',
    'eta_extra_item_minutes', 'eta_parallel_orders', 'eta_queue_minutes', 'eta_buffer_minutes', 'eta_max_minutes',
    'acceptance_mode', 'acceptance_timeout_seconds', 'sla_buffer_minutes'
  );
