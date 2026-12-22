import { tr, type Translate } from '../../lib/i18n';
import type { CancellationPolicy, PolicyRule, PolicyStage } from '../../types/api';

/*
 * The cancellation policy editor's rules. The generated sentence is customer copy (what checkout shows), so it stays
 * English like the server's own: it is never wrapped in t(). Mirrors server/src/domain/cancellation.ts (`templateRules`,
 * `summarise`, `POLICY_LIMITS`); policyRules.test.ts fails when the bounds drift. The server judges every save again.
 */

export type PolicyTemplate = CancellationPolicy['template'];
export type FixedTemplate = Exclude<PolicyTemplate, 'CUSTOM'>;

/** The stages a store sets rules for; the others are fixed by the platform. */
export const EDITABLE_STAGES = ['PLACED', 'PREPARING'] as const;
export type EditableStage = (typeof EDITABLE_STAGES)[number];

/** A free window longer than a day means nothing at a café counter (server `POLICY_LIMITS.windowMinutesMax`). */
export const WINDOW_MINUTES_MAX = 1440;

export const TEMPLATES: readonly { key: FixedTemplate; label: string; hint: string }[] = [
  { key: 'FLEXIBLE', label: tr('Flexible'), hint: tr('Free until the café starts the order.') },
  {
    key: 'STANDARD',
    label: tr('Standard'),
    hint: tr('Free for a few minutes after paying, then no cancellation.'),
  },
  { key: 'STRICT', label: tr('Strict'), hint: tr('No cancellation once the order is placed.') },
];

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

/** The rules a template stands for (the fixed stages left out: the sentence never states them). */
export function templateRules(template: FixedTemplate, standardMinutes: number): PolicyRule[] {
  const rules: Record<FixedTemplate, PolicyRule[]> = {
    FLEXIBLE: [free('PLACED'), forbidden('PREPARING')],
    STANDARD: [
      { ...free('PLACED'), withinMinutesOfPayment: standardMinutes },
      forbidden('PLACED'),
      forbidden('PREPARING'),
    ],
    STRICT: [forbidden('PLACED'), forbidden('PREPARING')],
  };
  return rules[template];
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

/** The sentence the customer reads, from the rules of the two editable stages: the server's `summarise`. */
export function summarise(rules: PolicyRule[]): string {
  const placed = rules.filter((r) => r.stage === 'PLACED');
  const preparing = rules.filter((r) => r.stage === 'PREPARING');
  const never = (stageRules: PolicyRule[]) => stageRules.every((r) => !r.customerMayCancel);
  if (never(placed) && never(preparing)) return 'No cancellation once your order is placed.';
  const first = `Before preparing starts: ${stagePhrase(placed)}.`;
  if (never(placed.slice(-1)) && never(preparing)) return first;
  const second = never(preparing)
    ? 'No cancellation once preparing starts.'
    : `Once preparing: ${stagePhrase(preparing)}.`;
  return `${first} ${second}`;
}

/** One stage of the custom form. `window` and `percent` are what was typed. */
export interface StageDraft {
  mayCancel: boolean;
  /** Minutes the customer may cancel after paying; empty: until the stage ends. */
  window: string;
  percent: string;
}
export type PolicyDraft = Record<EditableStage, StageDraft>;

/** The form's start from the active policy: its first rule of each stage (the form sets one window a stage). */
export function toPolicyDraft(rules: PolicyRule[]): PolicyDraft {
  const stage = (name: EditableStage): StageDraft => {
    const first = rules.find((r) => r.stage === name);
    return {
      mayCancel: first?.customerMayCancel ?? false,
      window: first?.withinMinutesOfPayment?.toString() ?? '',
      percent: String(first?.customerMayCancel ? first.refundPercent : 100),
    };
  };
  return { PLACED: stage('PLACED'), PREPARING: stage('PREPARING') };
}

/**
 * Whether the form can show these rules without losing any: each editable stage is one rule with no window, or one
 * rule with a window followed by "no cancellation" (exactly what `draftRules` writes). Anything else (a free window
 * then a full refund, say) would be flattened by the form, so the editor shows it read-only.
 */
export function isRepresentable(rules: PolicyRule[]): boolean {
  return EDITABLE_STAGES.every((name) => {
    const staged = rules.filter((r) => r.stage === name);
    const [first, second] = staged;
    if (!first) return false;
    if (staged.length === 1) return first.withinMinutesOfPayment === undefined;
    return (
      staged.length === 2 &&
      first.withinMinutesOfPayment !== undefined &&
      second?.withinMinutesOfPayment === undefined &&
      second?.customerMayCancel === false
    );
  });
}

const whole = (s: string): number | null => (/^\d+$/.test(s.trim()) ? Number(s.trim()) : null);

/** A stage's rules: inside the window the refund, then no cancellation; with no window, the refund until it ends. */
function stageRules(stage: EditableStage, d: StageDraft, maxFeePercent: number): PolicyRule[] {
  if (!d.mayCancel) return [forbidden(stage)];
  // No fee is allowed while the site's maximum is 0, so the percentage is not asked and is always 100.
  const refundPercent = maxFeePercent === 0 ? 100 : (whole(d.percent) ?? 0);
  const rule: PolicyRule = { stage, customerMayCancel: true, refundPercent };
  const minutes = whole(d.window);
  return d.window.trim() === ''
    ? [rule]
    : [{ ...rule, withinMinutesOfPayment: minutes ?? 0 }, forbidden(stage)];
}

/** The custom form's rules, in the order the API reads them. */
export function draftRules(draft: PolicyDraft, maxFeePercent: number): PolicyRule[] {
  return EDITABLE_STAGES.flatMap((s) => stageRules(s, draft[s], maxFeePercent));
}

export interface StageProblems {
  window?: string;
  percent?: string;
  /** Preparing may not refund more than Placed gives at its worst. */
  order?: string;
}

/** What is wrong with each stage, as the server will judge it (`validateRules`); empty objects when sendable. */
export function draftProblems(
  draft: PolicyDraft,
  maxFeePercent: number,
  t: Translate,
): Record<EditableStage, StageProblems> {
  const out: Record<EditableStage, StageProblems> = { PLACED: {}, PREPARING: {} };
  for (const s of EDITABLE_STAGES) {
    const d = draft[s];
    if (!d.mayCancel) continue;
    if (d.window.trim() !== '') {
      const m = whole(d.window);
      if (m === null || m < 1 || m > WINDOW_MINUTES_MAX)
        out[s].window = t('Enter 1 to {max} minutes, or leave it empty.', {
          max: WINDOW_MINUTES_MAX,
        });
    }
    const floor = 100 - maxFeePercent;
    const p = whole(d.percent);
    if (maxFeePercent > 0 && (p === null || p < floor || p > 100))
      out[s].percent = t('Enter {floor} to 100.', { floor });
  }
  // A refund never grows as the order moves on: "may not cancel" ranks below any refund.
  const worth = (r: PolicyRule) => (r.customerMayCancel ? r.refundPercent : -1);
  const placed = draftRules(draft, maxFeePercent).filter((r) => r.stage === 'PLACED');
  const preparing = draftRules(draft, maxFeePercent).filter((r) => r.stage === 'PREPARING');
  if (Math.max(...preparing.map(worth)) > Math.min(...placed.map(worth)))
    out.PREPARING.order = t('Preparing cannot refund more than Placed.');
  return out;
}

export const draftIsValid = (draft: PolicyDraft, maxFeePercent: number, t: Translate): boolean =>
  Object.values(draftProblems(draft, maxFeePercent, t)).every((p) => Object.keys(p).length === 0);

/** The body of PUT …/cancellation-policy. */
export const policyBody = (
  template: PolicyTemplate,
  draft: PolicyDraft,
  maxFeePercent: number,
): { template: FixedTemplate } | { template: 'CUSTOM'; rules: PolicyRule[] } =>
  template === 'CUSTOM' ? { template, rules: draftRules(draft, maxFeePercent) } : { template };
