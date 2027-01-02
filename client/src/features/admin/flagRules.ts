import type { FeatureFlag, FlagRules, Role } from '../../types/api';

/** Every flag's name on the Feature switches screen, in words an operator uses; a key missing here shows with its underscores gone. */
const NAMES: Record<string, string> = {
  modifiers: 'Dish options',
  pickup_qr: 'Pickup code check',
  notifications_push: 'Phone notifications',
  notifications_whatsapp: 'WhatsApp order updates',
  order_windows: 'Pre-orders',
  real_payments: 'Real payments',
  pay_at_counter: 'Payments off: pay at the counter',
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
  discovery: 'Restaurant search and My restaurants',
};

export function flagName(key: string): string {
  if (Object.hasOwn(NAMES, key)) return NAMES[key]!;
  const words = key.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The profile roles worth offering. STAFF is a leftover of the enum: no account has it (store teams are memberships). */
export const ROLE_LABELS: Record<Role, string> = {
  CUSTOMER: 'Customers',
  ADMIN: 'Admins',
  STAFF: 'Staff accounts',
};

/** The server's bounds (flagRulesSchema). */
const MAX_STORES = 100;

/** Who a flag reaches while it is on: "Everyone", or "2 cafés · Customers · 25% of signed-in people". Unreadable rules (null) keep it off. */
export function flagRulesSummary(rules: FeatureFlag['rules']): string {
  if (rules === null) return 'Off for everyone: its rules are damaged. Edit them to replace them.';
  const parts = [
    rules.storeIds && `${rules.storeIds.length} café${rules.storeIds.length === 1 ? '' : 's'}`,
    rules.roles?.map((role) => ROLE_LABELS[role]).join(', '),
    rules.percent !== undefined && `${rules.percent}% of signed-in people`,
  ].filter(Boolean);
  return parts.join(' · ') || 'Everyone';
}

/** The sheet's form: an empty list or blank percentage narrows nothing. */
export interface RulesDraft {
  storeIds: string[];
  roles: Role[];
  percent: string;
}

export const rulesDraft = (rules: FeatureFlag['rules']): RulesDraft => ({
  storeIds: rules?.storeIds ?? [],
  roles: rules?.roles ?? [],
  percent: rules?.percent === undefined ? '' : String(rules.percent),
});

type RuleKind = FeatureFlag['supportedRules'][number];

/** The body to send, or what to fix first. Empty lists, a blank percentage and what the flag cannot honour are left out. */
export function parseRules(
  draft: RulesDraft,
  supported: RuleKind[],
): { rules: FlagRules } | { storesError?: string; percentError?: string } {
  const storeIds = supported.includes('storeIds') ? draft.storeIds : [];
  const roles = supported.includes('roles') ? draft.roles : [];
  const percent = supported.includes('percent') ? draft.percent : '';
  const text = percent.trim();
  const storesError =
    storeIds.length > MAX_STORES ? `Pick at most ${MAX_STORES} cafés.` : undefined;
  const percentError =
    text && !(/^\d+$/.test(text) && Number(text) <= 100)
      ? 'Enter a whole number from 0 to 100, or leave it empty.'
      : undefined;
  if (storesError || percentError) return { storesError, percentError };
  return {
    rules: {
      ...(storeIds.length > 0 && { storeIds }),
      ...(roles.length > 0 && { roles }),
      ...(text && { percent: Number(text) }),
    },
  };
}

/** Why a part of the rules cannot be used on this flag (the parts it can are undefined), with what saving will drop. */
export function unsupportedReason(flag: FeatureFlag, kind: RuleKind): string | undefined {
  if (flag.supportedRules.includes(kind)) return undefined;
  const reason = flag.supportedRules.includes('storeIds')
    ? 'This switch is checked per café, not per person.'
    : 'This switch is the same for everyone.';
  return flag.rules?.[kind] === undefined
    ? reason
    : `${reason} Saving will remove the limit set here.`;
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
