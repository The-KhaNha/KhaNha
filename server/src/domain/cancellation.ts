/**
 * Cancellation policies (P5.8; docs/PAYMENTS.md "Cancellation policies"). Pure: the rules each template stands for,
 * the guardrails no policy can override, the sentence the customer reads, and what a cancellation refunds. A policy
 * is a list of rules per stage; the first rule that matches wins. SQL applies the percentage under the order's lock
 * (PR 16) and computes the amount itself; this module never sees money.
 */

export type PolicyTemplate = 'FLEXIBLE' | 'STANDARD' | 'STRICT' | 'CUSTOM';

/** The order states a customer's cancellation is judged in, in the order an order passes through them. */
export const POLICY_STAGES = ['AWAITING_ACCEPTANCE', 'PLACED', 'PREPARING', 'READY'] as const;
export type PolicyStage = (typeof POLICY_STAGES)[number];

/** The stages a store may set rules for; the other two are fixed by the platform. */
export const EDITABLE_STAGES = ['PLACED', 'PREPARING'] as const satisfies readonly PolicyStage[];

// A type, not an interface: the rules travel as JSON to set_cancellation_policy, and only a type fits Json.
export type PolicyRule = {
  stage: PolicyStage;
  /** Matches only this many minutes after paying, or less; absent, the stage's last rule, which always matches. */
  withinMinutesOfPayment?: number;
  customerMayCancel: boolean;
  /** Whole percent, 0–100; 0 when the customer may not cancel. */
  refundPercent: number;
};

/** What a store's policy holds, as the store and menu payloads carry it. */
export interface PolicySnapshot {
  version: number;
  template: PolicyTemplate;
  summary: string;
  rules: PolicyRule[];
}

/** Bounds a custom rule must keep (the zod schema reads them). */
export const POLICY_LIMITS = {
  /** A free window longer than a day means nothing at a café counter. */
  windowMinutesMax: 1440,
  /** Windows a stage may have before its last rule. */
  windowsPerStageMax: 3,
} as const;

/** Reasons the restaurant is at fault: each refunds 100% whatever the policy says (docs/PAYMENTS.md). */
export const RESTAURANT_FAULT_REASONS = [
  'REJECTED_BY_STORE',
  'ACCEPTANCE_TIMEOUT',
  'STOCK_UNAVAILABLE',
  'SLA_BREACH',
  'STORE_CANCELLED',
  'LATE_PAYMENT',
] as const;
export type RestaurantFaultReason = (typeof RESTAURANT_FAULT_REASONS)[number];

/** The policy a store with no row has, as version 0 (decision D15). */
const DEFAULT_TEMPLATE: Exclude<PolicyTemplate, 'CUSTOM'> = 'STANDARD';

const MINUTE_MS = 60 * 1000;

const free = (stage: PolicyStage): PolicyRule => ({
  stage,
  customerMayCancel: true,
  refundPercent: 100,
});
const forbidden = (stage: PolicyStage): PolicyRule => ({
  stage,
  customerMayCancel: false,
  refundPercent: 0,
});

/** The platform's two fixed stages around a store's own rules. */
function withFixedStages(editable: PolicyRule[]): PolicyRule[] {
  return [free('AWAITING_ACCEPTANCE'), ...editable, forbidden('READY')];
}

/** The smallest refund a cancellation the customer may make can give, under the site's maximum fee. */
const minRefund = (maxFeePercent: number): number => 100 - maxFeePercent;

/** The rules with every refund raised to what the site's maximum fee leaves; a refusal stays a refusal. */
function applyMaximum(rules: PolicyRule[], maxFeePercent: number): PolicyRule[] {
  const floor = minRefund(maxFeePercent);
  return rules.map((rule) =>
    rule.customerMayCancel && rule.refundPercent < floor ? { ...rule, refundPercent: floor } : rule,
  );
}

/**
 * A template's rules. None keeps a fee: each refunds everything or is refused (P7-B.7). STANDARD is free for the
 * site's `standard_cancel_minutes` after paying.
 */
export function templateRules(
  template: Exclude<PolicyTemplate, 'CUSTOM'>,
  standardMinutes: number,
): PolicyRule[] {
  const editable: Record<typeof template, PolicyRule[]> = {
    FLEXIBLE: [free('PLACED'), forbidden('PREPARING')],
    STANDARD: [
      { ...free('PLACED'), withinMinutesOfPayment: standardMinutes },
      forbidden('PLACED'),
      forbidden('PREPARING'),
    ],
    STRICT: [forbidden('PLACED'), forbidden('PREPARING')],
  };
  return withFixedStages(editable[template]);
}

/** A store's custom rules for the two editable stages, completed with the fixed ones. */
export function customRules(editable: PolicyRule[]): PolicyRule[] {
  return withFixedStages(editable);
}

/** What a rule is worth to the customer: refused below any refund, so "may not cancel" ranks under 0%. */
const worth = (rule: PolicyRule): number => (rule.customerMayCancel ? rule.refundPercent : -1);

/**
 * Every problem with a full rule list (fixed stages included), as short codes; empty when it may be saved. The
 * guardrails: before acceptance is always free, `READY` is never cancellable by the customer, the fee is never above
 * the site maximum, every stage ends with a rule that always matches, and a refund never grows as the order moves on
 * (in time within a stage, or from one stage to the next).
 */
export function validateRules(rules: PolicyRule[], maxFeePercent: number): string[] {
  const problems: string[] = [];
  const byStage = POLICY_STAGES.map((stage) => rules.filter((r) => r.stage === stage));
  if (rules.some((r) => !POLICY_STAGES.includes(r.stage))) problems.push('UNKNOWN_STAGE');
  // A stage's rules must sit together, in stage order, for "the first match wins" to read as written.
  if (byStage.flat().some((r, i) => r !== rules[i])) problems.push('STAGE_ORDER');

  for (const [index, stageRules] of byStage.entries()) {
    const stage = POLICY_STAGES[index]!;
    const last = stageRules.at(-1);
    if (!last || last.withinMinutesOfPayment !== undefined) problems.push(`${stage}:NO_FALLBACK`);
    const windows = stageRules.slice(0, -1);
    if (windows.some((r) => r.withinMinutesOfPayment === undefined))
      problems.push(`${stage}:UNREACHABLE_RULE`);
    if (windows.length > POLICY_LIMITS.windowsPerStageMax)
      problems.push(`${stage}:TOO_MANY_WINDOWS`);
    for (const [i, rule] of stageRules.entries()) {
      const prev = stageRules[i - 1];
      const minutes = rule.withinMinutesOfPayment;
      if (
        minutes !== undefined &&
        (!Number.isInteger(minutes) ||
          minutes < 1 ||
          minutes > POLICY_LIMITS.windowMinutesMax ||
          (prev?.withinMinutesOfPayment !== undefined && minutes <= prev.withinMinutesOfPayment))
      )
        problems.push(`${stage}:WINDOW`);
      if (
        !Number.isInteger(rule.refundPercent) ||
        rule.refundPercent < 0 ||
        rule.refundPercent > 100
      )
        problems.push(`${stage}:PERCENT`);
      if (!rule.customerMayCancel && rule.refundPercent !== 0) problems.push(`${stage}:PERCENT`);
      if (rule.customerMayCancel && rule.refundPercent < minRefund(maxFeePercent))
        problems.push(`${stage}:FEE_ABOVE_MAXIMUM`);
      if (prev && worth(rule) > worth(prev)) problems.push(`${stage}:REFUND_GROWS`);
    }
  }

  const [awaiting, placed, preparing, ready] = byStage;
  if (awaiting!.some((r) => worth(r) !== 100)) problems.push('AWAITING_ACCEPTANCE:NOT_FREE');
  if (ready!.some((r) => r.customerMayCancel)) problems.push('READY:CANCELLABLE');
  // Across stages: the worst outcome of a stage is at least the best of the next one.
  for (const [earlier, later] of [
    [awaiting, placed],
    [placed, preparing],
    [preparing, ready],
  ] as const) {
    const floor = Math.min(...earlier!.map(worth));
    const ceiling = Math.max(...later!.map(worth));
    if (earlier!.length > 0 && later!.length > 0 && ceiling > floor) {
      problems.push(`${later![0]!.stage}:REFUND_GROWS`);
    }
  }
  return [...new Set(problems)];
}

const minutes = (n: number): string => (n === 1 ? '1 minute' : `${n} minutes`);

function outcome(rule: PolicyRule): string {
  if (!rule.customerMayCancel) return 'no cancellation';
  if (rule.refundPercent === 100) return 'a full refund';
  if (rule.refundPercent === 0) return 'cancel without a refund';
  return `${rule.refundPercent}% back`;
}

function stagePhrase(rules: PolicyRule[]): string {
  return rules
    .map((rule, i) => {
      if (rule.withinMinutesOfPayment !== undefined)
        return `${outcome(rule)} within ${minutes(rule.withinMinutesOfPayment)} of paying`;
      return i === 0 ? outcome(rule) : `then ${outcome(rule)}`;
    })
    .join(', ');
}

/**
 * The sentence the customer reads at checkout, generated from the rules and never typed by a store. The fixed stages
 * are stated once on the policy page (PR 17), not in every summary.
 */
export function summarise(rules: PolicyRule[]): string {
  const placed = rules.filter((r) => r.stage === 'PLACED');
  const preparing = rules.filter((r) => r.stage === 'PREPARING');
  const never = (stageRules: PolicyRule[]) => stageRules.every((r) => !r.customerMayCancel);
  if (never(placed) && never(preparing)) return 'No cancellation once your order is placed.';
  const first = `Before preparing starts: ${stagePhrase(placed)}.`;
  // "then no cancellation" already says it for every later stage.
  if (never(placed.slice(-1)) && never(preparing)) return first;
  const second = never(preparing)
    ? 'No cancellation once preparing starts.'
    : `Once preparing: ${stagePhrase(preparing)}.`;
  return `${first} ${second}`;
}

/**
 * The policy a customer is shown: the store's active version, or the default as version 0, under the site's maximum
 * of the day. A maximum lowered after a version was saved raises its refunds here and in `evaluateCancellation`
 * alike, so the sentence and the refund never disagree. Only a CUSTOM policy's saved rules are read: a template
 * means its rules of today, so the site's free minutes reach every store on STANDARD at once.
 */
export function effectivePolicy(
  stored: Pick<PolicySnapshot, 'version' | 'template' | 'rules'> | null,
  maxFeePercent: number,
  standardMinutes: number,
): PolicySnapshot {
  const { version, template } = stored ?? { version: 0, template: DEFAULT_TEMPLATE };
  const rules =
    stored?.template === 'CUSTOM'
      ? applyMaximum(stored.rules, maxFeePercent)
      : templateRules(template as Exclude<PolicyTemplate, 'CUSTOM'>, standardMinutes);
  return { version, template, rules, summary: summarise(rules) };
}

/**
 * Until when the customer may cancel under the rule in force for the order's stage: its window's end, or null when the
 * stage has no time limit. Meaningful only while `evaluateCancellation` allows it.
 */
export function cancellableUntil(
  snapshot: Pick<PolicySnapshot, 'rules'>,
  order: { status: string; paidAt: Date },
): Date | null {
  const rules = snapshot.rules.filter((r) => r.stage === order.status);
  // The last window that still lets them cancel, unless the rule after every window does too.
  if (rules.at(-1)?.customerMayCancel) return null;
  const minutes = rules.filter((r) => r.customerMayCancel).at(-1)?.withinMinutesOfPayment;
  return minutes === undefined ? null : new Date(order.paidAt.getTime() + minutes * MINUTE_MS);
}

/** What `evaluateCancellation` knows of the order. */
export interface CancellableOrder {
  status: string;
  /** When the payment landed; null before it has. */
  paidAt: Date | null;
  /** Set once the order ran past its promise plus the buffer (PR 18). */
  slaBreachedAt?: Date | null;
}

export type CancelRequest =
  { by: 'CUSTOMER' } | { by: 'RESTAURANT'; reason: RestaurantFaultReason };

export type CancellationReason = 'CUSTOMER_CANCELLED' | RestaurantFaultReason;
export type RefusalReason = 'NOT_CANCELLABLE' | 'POLICY_FORBIDS';

export type CancellationDecision =
  | { allowed: true; refundPercent: number; reasonCode: CancellationReason }
  | { allowed: false; refundPercent: 0; reasonCode: RefusalReason };

const isStage = (status: string): status is PolicyStage =>
  (POLICY_STAGES as readonly string[]).includes(status);

/**
 * Whether the cancellation may happen and what share comes back, judged on the snapshot the customer agreed to at
 * payment, never the store's current policy. The guardrails hold whatever the snapshot says: the restaurant's fault
 * and a breach refund 100%, before acceptance is free, `READY` is refused, and the fee is capped at the maximum of
 * the day.
 */
export function evaluateCancellation(
  snapshot: Pick<PolicySnapshot, 'rules'>,
  order: CancellableOrder,
  request: CancelRequest,
  now: Date,
  maxFeePercent: number,
): CancellationDecision {
  const refused = (reasonCode: RefusalReason): CancellationDecision => ({
    allowed: false,
    refundPercent: 0,
    reasonCode,
  });
  // A finished order is never cancelled again, not even by the store: that would be a second refund. (A late payment
  // on an abandoned order is refunded by confirm_payment itself, never through here.)
  if (!isStage(order.status)) return refused('NOT_CANCELLABLE');
  if (request.by === 'RESTAURANT')
    return { allowed: true, refundPercent: 100, reasonCode: request.reason };
  if (order.status === 'READY' || order.paidAt === null) return refused('NOT_CANCELLABLE');
  if (order.status === 'AWAITING_ACCEPTANCE')
    return { allowed: true, refundPercent: 100, reasonCode: 'CUSTOMER_CANCELLED' };
  if (order.slaBreachedAt) return { allowed: true, refundPercent: 100, reasonCode: 'SLA_BREACH' };

  const elapsedMs = now.getTime() - order.paidAt.getTime();
  const rule = snapshot.rules.find(
    (r) =>
      r.stage === order.status &&
      (r.withinMinutesOfPayment === undefined || elapsedMs <= r.withinMinutesOfPayment * MINUTE_MS),
  );
  if (!rule?.customerMayCancel) return refused('POLICY_FORBIDS');
  const refundPercent = Math.min(100, Math.max(rule.refundPercent, minRefund(maxFeePercent)));
  return { allowed: true, refundPercent, reasonCode: 'CUSTOMER_CANCELLED' };
}
