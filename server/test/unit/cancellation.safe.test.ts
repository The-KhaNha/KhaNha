import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  cancellableUntil,
  customRules,
  effectivePolicy,
  evaluateCancellation,
  POLICY_LIMITS,
  POLICY_STAGES,
  RESTAURANT_FAULT_REASONS,
  summarise,
  templateRules,
  validateRules,
  type PolicyRule,
  type PolicyStage,
} from '../../src/domain/cancellation';

const PAID = new Date('2026-12-01T10:00:00Z');
const after = (minutes: number) => new Date(PAID.getTime() + minutes * 60 * 1000);
const customer = { by: 'CUSTOMER' } as const;

/** The customer's outcome at `status`, `minutes` after paying: the refund, or null when refused. */
function outcome(rules: PolicyRule[], status: string, minutes = 0, max = 50): number | null {
  const decision = evaluateCancellation(
    { rules },
    { status, paidAt: PAID },
    customer,
    after(minutes),
    max,
  );
  return decision.allowed ? decision.refundPercent : null;
}

describe('the templates (plans/ROADMAP.md P5.8)', () => {
  // [status, minutes after paying, FLEXIBLE, STANDARD, STRICT]
  const TABLE: [PolicyStage, number, number | null, number | null, number | null][] = [
    ['AWAITING_ACCEPTANCE', 30, 100, 100, 100],
    ['PLACED', 0, 100, 100, null],
    ['PLACED', 2, 100, 100, null],
    ['PLACED', 2.01, 100, null, null],
    ['PLACED', 60, 100, null, null],
    ['PREPARING', 1, null, null, null],
    ['READY', 1, null, null, null],
  ];
  it.each(TABLE)(
    '%s after %s min: FLEXIBLE %s, STANDARD %s, STRICT %s',
    (stage, minutes, ...want) => {
      const got = (['FLEXIBLE', 'STANDARD', 'STRICT'] as const).map((t) =>
        outcome(templateRules(t, 2), stage, minutes),
      );
      expect(got).toEqual(want);
    },
  );

  it('every template passes the guardrails at every maximum', () => {
    for (const max of [0, 30, 50, 100])
      for (const t of ['FLEXIBLE', 'STANDARD', 'STRICT'] as const)
        expect(validateRules(templateRules(t, 2), max), `${t} at ${max}`).toEqual([]);
  });
});

describe('summarise', () => {
  it.each([
    ['FLEXIBLE', 'Before preparing starts: a full refund. No cancellation once preparing starts.'],
    [
      'STANDARD',
      'Before preparing starts: a full refund within 2 minutes of paying, then no cancellation.',
    ],
    ['STRICT', 'No cancellation once your order is placed.'],
  ] as const)('%s', (template, sentence) => {
    expect(summarise(templateRules(template, 2))).toBe(sentence);
  });

  it('a custom policy reads both stages', () => {
    const rules = customRules([
      { stage: 'PLACED', withinMinutesOfPayment: 1, customerMayCancel: true, refundPercent: 100 },
      { stage: 'PLACED', customerMayCancel: true, refundPercent: 80 },
      { stage: 'PREPARING', withinMinutesOfPayment: 5, customerMayCancel: true, refundPercent: 60 },
      { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
    ]);
    expect(summarise(rules)).toBe(
      'Before preparing starts: a full refund within 1 minute of paying, then 80% back. Once preparing: 60% back within 5 minutes of paying, then no cancellation.',
    );
  });
});

describe('validateRules', () => {
  const rule = (stage: PolicyStage, refundPercent: number, within?: number): PolicyRule => ({
    stage,
    customerMayCancel: refundPercent >= 0,
    refundPercent: Math.max(refundPercent, 0),
    ...(within === undefined ? {} : { withinMinutesOfPayment: within }),
  });
  const custom = (...editable: PolicyRule[]) => validateRules(customRules(editable), 50);

  it.each<[string, PolicyRule[], string[]]>([
    [
      'a fee above the maximum',
      [rule('PLACED', 40), rule('PREPARING', -1)],
      ['PLACED:FEE_ABOVE_MAXIMUM'],
    ],
    ['a stage with no rule', [rule('PLACED', 100)], ['PREPARING:NO_FALLBACK']],
    [
      'a stage ending in a window',
      [rule('PLACED', 100, 5), rule('PREPARING', -1)],
      ['PLACED:NO_FALLBACK'],
    ],
    [
      'a rule after the fallback',
      [rule('PLACED', 100), rule('PLACED', 100, 5), rule('PREPARING', -1)],
      ['PLACED:NO_FALLBACK', 'PLACED:UNREACHABLE_RULE'],
    ],
    [
      'windows out of order',
      [rule('PLACED', 100, 5), rule('PLACED', 90, 5), rule('PLACED', 80), rule('PREPARING', -1)],
      ['PLACED:WINDOW'],
    ],
    [
      'a window past a day',
      [
        rule('PLACED', 100, POLICY_LIMITS.windowMinutesMax + 1),
        rule('PLACED', 80),
        rule('PREPARING', -1),
      ],
      ['PLACED:WINDOW'],
    ],
    [
      'four windows in a stage',
      [1, 2, 3, 4]
        .map((m) => rule('PLACED', 100, m))
        .concat(rule('PLACED', 90), rule('PREPARING', -1)),
      ['PLACED:TOO_MANY_WINDOWS'],
    ],
    [
      'a refund growing in time',
      [rule('PLACED', 60, 5), rule('PLACED', 80), rule('PREPARING', -1)],
      ['PLACED:REFUND_GROWS'],
    ],
    [
      'a refund growing into preparing',
      [rule('PLACED', 60), rule('PREPARING', 80)],
      ['PREPARING:REFUND_GROWS'],
    ],
    [
      'preparing allowed after placed refused',
      [rule('PLACED', -1), rule('PREPARING', 50)],
      ['PREPARING:REFUND_GROWS'],
    ],
    [
      'a refusal that still refunds',
      [{ ...rule('PLACED', -1), refundPercent: 10 }, rule('PREPARING', -1)],
      ['PLACED:PERCENT'],
    ],
    ['a fractional percentage', [rule('PLACED', 75.5), rule('PREPARING', -1)], ['PLACED:PERCENT']],
    ['the stages out of order', [rule('PREPARING', -1), rule('PLACED', 100)], ['STAGE_ORDER']],
  ])('refuses %s', (_label, editable, problems) => {
    expect(custom(...editable)).toEqual(problems);
  });

  it('refuses a policy that charges before acceptance or lets READY be cancelled', () => {
    const rules = templateRules('FLEXIBLE', 2).map((r) =>
      r.stage === 'AWAITING_ACCEPTANCE'
        ? { ...r, refundPercent: 50 }
        : r.stage === 'READY'
          ? { ...r, customerMayCancel: true, refundPercent: 100 }
          : r,
    );
    expect(validateRules(rules, 50)).toEqual(
      expect.arrayContaining(['AWAITING_ACCEPTANCE:NOT_FREE', 'READY:CANCELLABLE']),
    );
  });
});

describe('cancellableUntil', () => {
  const until = (rules: ReturnType<typeof templateRules>, status = 'PLACED') =>
    cancellableUntil({ rules }, { status, paidAt: PAID });

  it('is the end of the free window, or null where only the café starting the order ends it', () => {
    expect(until(templateRules('STANDARD', 3))).toEqual(new Date(PAID.getTime() + 3 * 60_000));
    expect(until(templateRules('FLEXIBLE', 3))).toBeNull();
  });

  it('is the last window that still lets the customer cancel', () => {
    const rules = customRules([
      { stage: 'PLACED', withinMinutesOfPayment: 2, customerMayCancel: true, refundPercent: 100 },
      { stage: 'PLACED', withinMinutesOfPayment: 5, customerMayCancel: true, refundPercent: 100 },
      { stage: 'PLACED', withinMinutesOfPayment: 9, customerMayCancel: false, refundPercent: 0 },
      { stage: 'PLACED', customerMayCancel: false, refundPercent: 0 },
      { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
    ]);
    expect(until(rules)).toEqual(new Date(PAID.getTime() + 5 * 60_000));
  });
});

describe('evaluateCancellation', () => {
  const strict = templateRules('STRICT', 2);

  it.each(RESTAURANT_FAULT_REASONS)('the restaurant at fault (%s) refunds 100%%', (reason) => {
    expect(
      evaluateCancellation(
        { rules: strict },
        { status: 'PREPARING', paidAt: PAID },
        { by: 'RESTAURANT', reason },
        PAID,
        50,
      ),
    ).toEqual({ allowed: true, refundPercent: 100, reasonCode: reason });
  });

  it.each(['PENDING_PAYMENT', 'COLLECTED', 'CANCELLED', 'REJECTED', 'EXPIRED', 'ABANDONED'])(
    'not even the restaurant can cancel a %s order (no second refund)',
    (status) => {
      expect(
        evaluateCancellation(
          { rules: strict },
          { status, paidAt: PAID },
          { by: 'RESTAURANT', reason: 'STORE_CANCELLED' },
          PAID,
          50,
        ),
      ).toEqual({ allowed: false, refundPercent: 0, reasonCode: 'NOT_CANCELLABLE' });
    },
  );

  it('a breach lets the customer cancel for 100% whatever the policy', () => {
    expect(
      evaluateCancellation(
        { rules: strict },
        { status: 'PREPARING', paidAt: PAID, slaBreachedAt: after(20) },
        customer,
        after(25),
        50,
      ),
    ).toEqual({ allowed: true, refundPercent: 100, reasonCode: 'SLA_BREACH' });
  });

  it.each(['PENDING_PAYMENT', 'COLLECTED', 'CANCELLED', 'EXPIRED', 'READY'])(
    'refuses at %s as not cancellable',
    (status) => {
      expect(
        evaluateCancellation({ rules: strict }, { status, paidAt: PAID }, customer, PAID, 50),
      ).toEqual({
        allowed: false,
        refundPercent: 0,
        reasonCode: 'NOT_CANCELLABLE',
      });
    },
  );

  it('refuses an order not yet paid', () => {
    const decision = evaluateCancellation(
      { rules: strict },
      { status: 'PLACED', paidAt: null },
      customer,
      PAID,
      50,
    );
    expect(decision.reasonCode).toBe('NOT_CANCELLABLE');
  });

  it('refuses where the policy forbids it', () => {
    expect(outcome(strict, 'PLACED')).toBeNull();
    expect(
      evaluateCancellation(
        { rules: strict },
        { status: 'PLACED', paidAt: PAID },
        customer,
        PAID,
        50,
      ).reasonCode,
    ).toBe('POLICY_FORBIDS');
  });

  it('caps the fee at the maximum of the day, whatever the snapshot says', () => {
    const keepsAll = customRules([
      { stage: 'PLACED', customerMayCancel: true, refundPercent: 0 },
      { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
    ]);
    expect(outcome(keepsAll, 'PLACED', 1, 50)).toBe(50);
    expect(outcome(keepsAll, 'PLACED', 1, 20)).toBe(80);
  });
});

describe('effectivePolicy', () => {
  it('a store with no policy gets STANDARD as version 0', () => {
    expect(effectivePolicy(null, 50, 2)).toEqual({
      version: 0,
      template: 'STANDARD',
      rules: templateRules('STANDARD', 2),
      summary: summarise(templateRules('STANDARD', 2)),
    });
  });

  it('a template means its rules of today, whatever its saved row holds; CUSTOM means what was saved', () => {
    const rules = customRules([
      { stage: 'PLACED', customerMayCancel: true, refundPercent: 100 },
      { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
    ]);
    const standard = effectivePolicy({ version: 4, template: 'STANDARD', rules }, 0, 1);
    expect(standard).toMatchObject({ version: 4, rules: templateRules('STANDARD', 1) });
    expect(standard.summary).toBe(
      'Before preparing starts: a full refund within 1 minute of paying, then no cancellation.',
    );
    expect(effectivePolicy({ version: 4, template: 'CUSTOM', rules }, 0, 1).rules).toEqual(rules);
  });

  it('a lowered maximum raises a saved policy and its sentence together', () => {
    const saved = {
      version: 3,
      template: 'CUSTOM' as const,
      rules: customRules([
        { stage: 'PLACED', customerMayCancel: true, refundPercent: 50 },
        { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
      ]),
    };
    const shown = effectivePolicy(saved, 20, 2);
    expect(shown.version).toBe(3);
    expect(shown.summary).toContain('80% back');
    expect(outcome(shown.rules, 'PLACED', 10, 20)).toBe(80);
  });
});

// Properties (P5 PR 04): a valid custom policy, built so it always passes the guardrails.
const maxArb = fc.integer({ min: 0, max: 100 });
/** A stage's outcomes, best first; below the floor reads as "may not cancel". */
const worths = (floor: number, ceiling: number, n: number) =>
  fc
    .array(fc.integer({ min: floor - 1, max: ceiling }), { minLength: n, maxLength: n })
    .map((values) => values.sort((a, b) => b - a));
const windows = (n: number) =>
  fc
    .uniqueArray(fc.integer({ min: 1, max: POLICY_LIMITS.windowMinutesMax }), {
      minLength: n,
      maxLength: n,
    })
    .map((m) => m.sort((a, b) => a - b));
const stageRules = (
  stage: PolicyStage,
  floor: number,
  values: number[],
  mins: number[],
): PolicyRule[] =>
  values.map((v, i) => ({
    stage,
    customerMayCancel: v >= floor,
    refundPercent: v >= floor ? v : 0,
    ...(i < mins.length ? { withinMinutesOfPayment: mins[i] } : {}),
  }));

const policyArb = (maxFee = maxArb) =>
  maxFee.chain((max) => {
    const floor = 100 - max;
    return fc
      .tuple(fc.nat(POLICY_LIMITS.windowsPerStageMax), fc.nat(POLICY_LIMITS.windowsPerStageMax))
      .chain(([k1, k2]) =>
        fc.tuple(worths(floor, 100, k1 + 1), windows(k1), windows(k2)).chain(([placed, w1, w2]) =>
          worths(floor, placed.at(-1)!, k2 + 1).map((preparing) => ({
            max,
            rules: customRules([
              ...stageRules('PLACED', floor, placed, w1),
              ...stageRules('PREPARING', floor, preparing, w2),
            ]),
          })),
        ),
      );
  });

const value = (rules: PolicyRule[], stage: PolicyStage, minutes: number, max: number) =>
  outcome(rules, stage, minutes, max) ?? -1;

describe('properties', () => {
  it('every generated policy passes the guardrails', () => {
    fc.assert(fc.property(policyArb(), ({ rules, max }) => validateRules(rules, max).length === 0));
  });

  it('a restaurant-fault reason is always 100%', () => {
    fc.assert(
      fc.property(
        policyArb(),
        fc.constantFrom(...POLICY_STAGES),
        fc.constantFrom(...RESTAURANT_FAULT_REASONS),
        fc.nat(3000),
        ({ rules, max }, status, reason, minutes) =>
          evaluateCancellation(
            { rules },
            { status, paidAt: PAID },
            { by: 'RESTAURANT', reason },
            after(minutes),
            max,
          ).refundPercent === 100,
      ),
    );
  });

  it('the refund never grows as the order moves on, in stage or in time', () => {
    fc.assert(
      fc.property(policyArb(), fc.nat(3000), fc.nat(3000), ({ rules, max }, a, b) => {
        const [early, late] = a <= b ? [a, b] : [b, a];
        for (const stage of POLICY_STAGES)
          expect(value(rules, stage, early, max)).toBeGreaterThanOrEqual(
            value(rules, stage, late, max),
          );
        for (const [i, stage] of POLICY_STAGES.slice(1).entries())
          expect(value(rules, POLICY_STAGES[i]!, early, max)).toBeGreaterThanOrEqual(
            value(rules, stage, early, max),
          );
      }),
    );
  });

  it('with a maximum fee of 0, a customer’s cancellation is refused or refunds everything', () => {
    const template = fc
      .constantFrom('FLEXIBLE' as const, 'STANDARD' as const, 'STRICT' as const)
      .map((t) => templateRules(t, 2));
    const valid = fc.oneof(
      template,
      policyArb(fc.constant(0)).map(({ rules }) => rules),
    );
    fc.assert(
      fc.property(valid, fc.constantFrom(...POLICY_STAGES), fc.nat(3000), (rules, stage, m) => {
        expect(validateRules(rules, 0)).toEqual([]);
        // The rules themselves hold no fee, not only the cap over them: the sentence is written from the rules.
        for (const rule of rules) expect(rule.refundPercent).toBe(rule.customerMayCancel ? 100 : 0);
        expect([null, 100]).toContain(outcome(rules, stage, m, 0));
      }),
    );
  });

  it('a custom rule that keeps any fee is refused while the maximum is 0', () => {
    for (const refundPercent of [0, 50, 99]) {
      const rules = customRules([
        { stage: 'PLACED', customerMayCancel: true, refundPercent },
        { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
      ]);
      expect(validateRules(rules, 0)).toContain('PLACED:FEE_ABOVE_MAXIMUM');
    }
  });

  it('the fee never exceeds the maximum, even for rules that skipped validation', () => {
    const anyRule = fc.record({
      stage: fc.constantFrom(...POLICY_STAGES),
      customerMayCancel: fc.boolean(),
      refundPercent: fc.integer({ min: -50, max: 150 }),
    });
    fc.assert(
      fc.property(
        fc.array(anyRule),
        maxArb,
        fc.constantFrom(...POLICY_STAGES),
        fc.nat(3000),
        (rules, max, status, m) => {
          const d = evaluateCancellation(
            { rules },
            { status, paidAt: PAID },
            customer,
            after(m),
            max,
          );
          if (!d.allowed) return status !== 'AWAITING_ACCEPTANCE';
          return d.refundPercent <= 100 && 100 - d.refundPercent <= max && status !== 'READY';
        },
      ),
    );
  });
});
