import { describe, expect, it } from 'vitest';
import { customRules, evaluateCancellation, templateRules } from '../../src/domain/cancellation';
import { setCancellationPolicySchema } from '../../src/schemas/cancellationPolicy.schema';

const placed = (over: Record<string, unknown> = {}) => ({
  stage: 'PLACED',
  customerMayCancel: true,
  refundPercent: 50,
  ...over,
});
const preparing = { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 };
const ok = (body: unknown) => setCancellationPolicySchema.safeParse(body).success;
const custom = (rule: Record<string, unknown>) => ({
  template: 'CUSTOM',
  rules: [rule, preparing],
});

describe('setCancellationPolicySchema bounds', () => {
  it.each(['FLEXIBLE', 'STANDARD', 'STRICT'])('accepts the template %s', (template) => {
    expect(ok({ template })).toBe(true);
  });

  it.each([
    ['window 0', placed({ withinMinutesOfPayment: 0 }), false],
    ['window 1', placed({ withinMinutesOfPayment: 1 }), true],
    ['window 1440', placed({ withinMinutesOfPayment: 1440 }), true],
    ['window 1441', placed({ withinMinutesOfPayment: 1441 }), false],
    ['window 1.5', placed({ withinMinutesOfPayment: 1.5 }), false],
    ['window "5"', placed({ withinMinutesOfPayment: '5' }), false],
    ['percent -1', placed({ refundPercent: -1 }), false],
    ['percent 0', placed({ refundPercent: 0 }), true],
    ['percent 100', placed({ refundPercent: 100 }), true],
    ['percent 101', placed({ refundPercent: 101 }), false],
    ['percent 50.5', placed({ refundPercent: 50.5 }), false],
    ['percent null', placed({ refundPercent: null }), false],
    ['customerMayCancel "true"', placed({ customerMayCancel: 'true' }), false],
    ['stage READY', placed({ stage: 'READY' }), false],
    ['stage AWAITING_ACCEPTANCE', placed({ stage: 'AWAITING_ACCEPTANCE' }), false],
    ['extra field', placed({ price: 1 }), false],
  ])('rule with %s -> %s', (_label, rule, expected) => {
    expect(ok(custom(rule))).toBe(expected);
  });

  it.each([
    [1, false],
    [2, true],
    [8, true],
    [9, false],
  ])('%i rules -> %s', (count, expected) => {
    const rules = Array.from({ length: count }, (_, i) => (i === 0 ? placed() : preparing));
    expect(ok({ template: 'CUSTOM', rules })).toBe(expected);
  });

  it.each([null, 'STRICT', [], {}, { template: 'STRICT', rules: [] }])('refuses %j', (body) => {
    expect(ok(body)).toBe(false);
  });
});

describe('evaluateCancellation window edges', () => {
  const paidAt = new Date('2026-12-01T10:00:00Z');
  const rules = templateRules('STANDARD', 2);
  const run = (seconds: number) =>
    evaluateCancellation(
      { rules },
      { status: 'PLACED', paidAt },
      { by: 'CUSTOMER' },
      new Date(paidAt.getTime() + seconds * 1000),
      50,
    );

  it('exactly at the window edge is still free; one second later it is refused', () => {
    expect(run(120)).toMatchObject({ allowed: true, refundPercent: 100 });
    expect(run(121)).toMatchObject({ allowed: false, reasonCode: 'POLICY_FORBIDS' });
  });

  it('a site maximum of 100% leaves no floor, and of 0% forces a full refund', () => {
    const half = customRules([
      { stage: 'PLACED', customerMayCancel: true, refundPercent: 50 },
      { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
    ]);
    const at = (max: number) =>
      evaluateCancellation(
        { rules: half },
        { status: 'PLACED', paidAt },
        { by: 'CUSTOMER' },
        new Date(paidAt.getTime() + 600_000),
        max,
      );
    expect(at(100)).toMatchObject({ refundPercent: 50 });
    expect(at(0)).toMatchObject({ refundPercent: 100 });
  });
});
