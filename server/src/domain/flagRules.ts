import type { Role } from '../types/enums';

export type FlagRuleKind = 'storeIds' | 'roles' | 'percent';

/** Who is asking. Each is optional: a signed-out caller has no user or role, a site-wide check no store. */
export interface FlagContext {
  userId?: string;
  role?: Role;
  storeId?: string;
}

const STORE = ['storeIds'] as const;
const PERSON = ['storeIds', 'roles', 'percent'] as const;

/**
 * The rule kinds each flag can honour: only what EVERY place that reads it knows. A rule on anything else reads as
 * "no match" there and turns the feature off for everyone, so `PATCH /api/admin/flags/:key` refuses it. `isEnabled`'s
 * type makes each server call pass what is claimed here. The client reading `/api/config`'s `features` knows nobody,
 * so a flag it reads there supports nothing (server/test/unit/flag-rules.safe.test.ts). A key not listed supports
 * nothing.
 */
export const FLAG_RULES = {
  acceptance_flow: STORE,
  announcements: [],
  cancellation_by_customer: PERSON,
  // The home page belongs to no store, and /api/config decides its flags for nobody (P12).
  discovery: [],
  google_sign_in: [],
  modifiers: STORE,
  notifications_push: [],
  notifications_whatsapp: [],
  order_windows: STORE,
  pay_at_counter: STORE,
  pickup_qr: STORE,
  real_payments: STORE,
  reviews: PERSON,
  usuals: [],
  verify_email_to_order: PERSON,
  verify_phone_to_order: PERSON,
  whatsapp_chat: STORE,
  // A chat from a number with no account has no user.
  whatsapp_ordering: STORE,
} as const satisfies Record<string, readonly FlagRuleKind[]>;

interface ContextField {
  storeIds: 'storeId';
  roles: 'role';
  percent: 'userId';
}
type Kinds<K> = K extends keyof typeof FLAG_RULES ? (typeof FLAG_RULES)[K][number] : never;

/** What a call evaluating flag `K` must pass: the fields its supported rules read. */
export type FlagContextFor<K extends string> = FlagContext &
  Required<Pick<FlagContext, ContextField[Kinds<K>]>>;

export function supportedRules(key: string): FlagRuleKind[] {
  return Object.hasOwn(FLAG_RULES, key) ? [...FLAG_RULES[key as keyof typeof FLAG_RULES]] : [];
}

/** Why these rules cannot be saved on this flag, or null when every kind they name is supported. */
export function ruleRefusal(key: string, rules: Partial<Record<FlagRuleKind, unknown>>) {
  const supported = supportedRules(key);
  const named = Object.entries(rules).filter(([, value]) => value !== undefined);
  if (named.every(([kind]) => supported.includes(kind as FlagRuleKind))) return null;
  return supported.includes('storeIds')
    ? `${key} is checked per café, not per person, so it can't be limited by account type or percentage.`
    : `${key} is checked for everyone at once, so it can't be limited by café, account type or percentage.`;
}
