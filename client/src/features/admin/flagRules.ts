import type { FeatureFlag } from '../../types/api';

/** Every flag's name on the Feature switches screen, in words an operator uses; a key missing here shows with its underscores gone. */
const NAMES: Record<string, string> = {
  modifiers: 'Dish options',
  pickup_qr: 'Pickup code check',
  notifications_push: 'Phone notifications',
  notifications_whatsapp: 'WhatsApp order updates',
  order_windows: 'Pre-orders',
  real_payments: 'Real payments',
  acceptance_flow: 'Cafés accept orders first',
  cancellation_by_customer: 'Customers cancel their own orders',
  announcements: 'Menu banner and notices',
  verify_email_to_order: 'Confirmed email to order',
  verify_phone_to_order: 'Confirmed phone to order',
  google_sign_in: 'Sign in with Google',
  whatsapp_chat: 'WhatsApp chat with cafés',
  whatsapp_ordering: 'Ordering on WhatsApp',
  reviews: 'Ratings and reviews',
  usuals: 'Your usuals',
};

export function flagName(key: string): string {
  if (Object.hasOwn(NAMES, key)) return NAMES[key]!;
  const words = key.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Who a flag is limited to while it is on, or null for everyone. Unreadable rules (null) keep it off. The switch still turns the whole flag on or off. */
export function flagLimit(rules: FeatureFlag['rules']): string | null {
  if (rules === null)
    return 'Off for everyone: its limits are damaged. Ask a developer to fix them.';
  const parts = [
    rules.storeIds &&
      `${rules.storeIds.length} restaurant${rules.storeIds.length === 1 ? '' : 's'}`,
    rules.roles && `${rules.roles.map((role) => role.toLowerCase()).join(' and ')} accounts`,
    rules.percent !== undefined && `${rules.percent}% of signed-in people`,
  ].filter(Boolean);
  return parts.length > 0 ? `When on, only for ${parts.join(', ')}.` : null;
}

/** "6 on · 2 off". Damaged rules keep a flag off for everyone, whatever its switch says. */
export function flagSummary(flags: FeatureFlag[]): string {
  const on = flags.filter((flag) => flag.enabled && flag.rules !== null).length;
  return `${on} on · ${flags.length - on} off`;
}

/** Damaged rules first, since they need someone to act; then by the shown name. */
export const sortFlags = (flags: FeatureFlag[]) =>
  [...flags].sort(
    (a, b) =>
      Number(b.rules === null) - Number(a.rules === null) ||
      flagName(a.key).localeCompare(flagName(b.key)),
  );
