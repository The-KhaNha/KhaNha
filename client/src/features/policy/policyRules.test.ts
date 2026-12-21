import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  WINDOW_MINUTES_MAX,
  draftIsValid,
  draftProblems,
  draftRules,
  isRepresentable,
  policyBody,
  summarise,
  templateRules,
  toPolicyDraft,
  type PolicyDraft,
} from './policyRules';
import type { PolicyRule } from '../../types/api';

const t = (key: string, vars?: Record<string, string | number>) =>
  key.replace(/\{(\w+)\}/g, (_, name: string) => String(vars?.[name]));

// Read as text, not imported: the container build sees only client/ (see etaRules.test.ts).
const server = readFileSync(
  join(__dirname, '../../../../server/src/domain/cancellation.ts'),
  'utf8',
);

describe("the bounds are the server's", () => {
  it('has the same free-window maximum as POLICY_LIMITS', () => {
    const found = /windowMinutesMax: (\d+)/.exec(server);
    expect(WINDOW_MINUTES_MAX).toBe(Number(found?.[1]));
  });

  it('edits the same stages as EDITABLE_STAGES', () => {
    expect(/EDITABLE_STAGES = \['PLACED', 'PREPARING'\]/.test(server)).toBe(true);
  });
});

describe('summarise (the sentences the server generates)', () => {
  it.each([
    ['FLEXIBLE', 'Before preparing starts: a full refund. No cancellation once preparing starts.'],
    [
      'STANDARD',
      'Before preparing starts: a full refund within 5 minutes of paying, then no cancellation.',
    ],
    ['STRICT', 'No cancellation once your order is placed.'],
  ] as const)('%s', (template, sentence) => {
    expect(summarise(templateRules(template, 5))).toBe(sentence);
  });

  it('says one minute in the singular', () => {
    expect(summarise(templateRules('STANDARD', 1))).toContain('within 1 minute of paying');
  });

  it('reads a custom policy', () => {
    const rules = draftRules(
      {
        PLACED: { mayCancel: true, window: '10', percent: '80' },
        PREPARING: { mayCancel: false, window: '', percent: '100' },
      },
      30,
    );
    expect(summarise(rules)).toBe(
      'Before preparing starts: 80% back within 10 minutes of paying, then no cancellation.',
    );
    expect(
      summarise(
        draftRules(
          {
            PLACED: { mayCancel: true, window: '', percent: '100' },
            PREPARING: { mayCancel: true, window: '', percent: '50' },
          },
          50,
        ),
      ),
    ).toBe('Before preparing starts: a full refund. Once preparing: 50% back.');
  });
});

const draft = (over: Partial<PolicyDraft> = {}): PolicyDraft => ({
  PLACED: { mayCancel: true, window: '', percent: '100' },
  PREPARING: { mayCancel: false, window: '', percent: '100' },
  ...over,
});

describe('the custom form', () => {
  it('always refunds in full while the site allows no fee, whatever was typed', () => {
    const rules = draftRules(draft({ PLACED: { mayCancel: true, window: '5', percent: '40' } }), 0);
    expect(rules.filter((r) => r.customerMayCancel).map((r) => r.refundPercent)).toEqual([100]);
    expect(
      draftIsValid(draft({ PLACED: { mayCancel: true, window: '', percent: 'x' } }), 0, t),
    ).toBe(true);
  });

  it('holds each percentage above what the maximum fee leaves', () => {
    const low = draft({ PLACED: { mayCancel: true, window: '', percent: '60' } });
    expect(draftProblems(low, 30, t).PLACED.percent).toBe('Enter 70 to 100.');
    expect(
      draftIsValid(draft({ PLACED: { mayCancel: true, window: '', percent: '70' } }), 30, t),
    ).toBe(true);
  });

  it.each(['0', '1441', '1.5', 'abc', '-3'])('refuses a window of %s', (window) => {
    const bad = draft({ PLACED: { mayCancel: true, window, percent: '100' } });
    expect(draftProblems(bad, 0, t).PLACED.window).toBeDefined();
  });

  it('never lets Preparing refund more than Placed', () => {
    const grows = draft({
      PLACED: { mayCancel: true, window: '5', percent: '100' },
      PREPARING: { mayCancel: true, window: '', percent: '100' },
    });
    expect(draftProblems(grows, 0, t).PREPARING.order).toBeDefined();
  });

  it('round-trips the active policy and builds the request body', () => {
    const rules = templateRules('STANDARD', 5);
    expect(toPolicyDraft(rules)).toEqual({
      PLACED: { mayCancel: true, window: '5', percent: '100' },
      PREPARING: { mayCancel: false, window: '', percent: '100' },
    });
    expect(policyBody('STRICT', draft(), 0)).toEqual({ template: 'STRICT' });
    expect(policyBody('CUSTOM', draft(), 0)).toEqual({
      template: 'CUSTOM',
      rules: [
        { stage: 'PLACED', customerMayCancel: true, refundPercent: 100 },
        { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
      ],
    });
  });
});

describe('isRepresentable', () => {
  it.each(['FLEXIBLE', 'STANDARD', 'STRICT'] as const)('is true for the %s rules', (key) => {
    expect(isRepresentable(templateRules(key, 5))).toBe(true);
  });

  it('is true for what the form writes, and false for rules it would flatten', () => {
    expect(isRepresentable(draftRules(toPolicyDraft(templateRules('STANDARD', 5)), 0))).toBe(true);
    const freeThenFull: PolicyRule[] = [
      { stage: 'PLACED', customerMayCancel: true, refundPercent: 100, withinMinutesOfPayment: 5 },
      { stage: 'PLACED', customerMayCancel: true, refundPercent: 100 },
      { stage: 'PREPARING', customerMayCancel: false, refundPercent: 0 },
    ];
    expect(isRepresentable(freeThenFull)).toBe(false);
    expect(isRepresentable([])).toBe(false);
  });
});
