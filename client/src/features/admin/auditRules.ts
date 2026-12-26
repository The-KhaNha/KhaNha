import type { AdminAuditEntry } from '../../types/api';

// Mirrors the server's list (schemas/admin.schema.ts); audit-types-parity.safe.test.ts compares the two.
export const AUDIT_ENTITY_TYPES = [
  'site_settings',
  'order',
  'profile',
  'menu_item',
  'feature_flag',
  'brand',
  'store',
  'membership',
  'store_settings',
  'store_hours',
  'schedule_exception',
  'invite',
  'brand_invite',
  'modifier_group',
  'modifier_option',
  'cancellation_policy',
  'complaint',
  'review',
  'item_cost',
  'option_cost',
  'expense',
  'order_window',
  'order_window_run',
  'announcement',
  'store_whatsapp',
  'store_chat',
  'recon_exception',
  'refund',
] as const;

export function entityTypeName(type: string): string {
  const words = type.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const VALUE_MAX = 120;

function fullValue(value: unknown): string {
  if (value === null || value === undefined) return 'empty';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function formatAuditValue(value: unknown): string {
  // By code point, so the cut never leaves half an emoji.
  const chars = Array.from(fullValue(value));
  return chars.length > VALUE_MAX ? `${chars.slice(0, VALUE_MAX).join('')}…` : chars.join('');
}

/** The values are whole: the screen cuts them with formatAuditValue until the row is expanded. */
export function changeLines(
  changes: AdminAuditEntry['changes'],
): { field: string; from: string; to: string }[] {
  return Object.entries(changes ?? {}).map(([field, [from, to]]) => ({
    field,
    from: fullValue(from),
    to: fullValue(to),
  }));
}

/**
 * A date field's day as the API's timestamp: local midnight, `addDays` later (`to` is exclusive, so it takes the next
 * midnight). Anything else from a hand-edited URL goes as it is, for the server to refuse with its own message: that
 * includes a day the calendar lacks (30 February), which Date would roll into March.
 */
export function auditDayIso(day: string, addDays = 0): string {
  const date = new Date(`${day}T00:00:00`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || date.getDate() !== Number(day.slice(8))) return day;
  date.setDate(date.getDate() + addDays);
  return date.toISOString();
}
