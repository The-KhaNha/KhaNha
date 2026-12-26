import { describe, expect, it } from 'vitest';
import type { FeatureFlag } from '../../types/api';
import {
  flagName,
  flagRulesSummary,
  flagSummary,
  parseRules,
  rulesDraft,
  sortFlags,
} from './flagRules';

const ALL: FeatureFlag['supportedRules'] = ['storeIds', 'roles', 'percent'];

const flag = (key: string, enabled: boolean, rules: FeatureFlag['rules'] = {}) =>
  ({ key, enabled, rules }) as FeatureFlag;

describe('flagName', () => {
  it('names the shipped flags in plain words, and reads any other from its key', () => {
    expect(['modifiers', 'pickup_qr', 'notifications_push'].map(flagName)).toEqual([
      'Dish options',
      'Pickup code check',
      'Phone notifications',
    ]);
    expect(flagName('order_windows')).toBe('Pre-orders');
    expect(flagName('menu_v2_enabled')).toBe('Menu v2 enabled');
  });
});

describe('flagRulesSummary', () => {
  it('says who a flag reaches', () => {
    expect(flagRulesSummary({})).toBe('Everyone');
    expect(flagRulesSummary(null)).toMatch(/^Off for everyone/);
    expect(flagRulesSummary({ storeIds: ['a'] })).toBe('1 café');
    expect(
      flagRulesSummary({ storeIds: ['a', 'b'], roles: ['CUSTOMER', 'ADMIN'], percent: 0 }),
    ).toBe('2 cafés · Customers, Admins · 0% of signed-in people');
  });
});

describe('rulesDraft and parseRules', () => {
  it('round-trips stored rules, keeping a percentage of 0', () => {
    const rules = { storeIds: ['a'], roles: ['ADMIN' as const], percent: 0 };
    expect(parseRules(rulesDraft(rules), ALL)).toEqual({ rules });
  });

  it('leaves out what is empty, so nothing narrows it', () => {
    expect(parseRules(rulesDraft(null), ALL)).toEqual({ rules: {} });
    expect(parseRules({ storeIds: [], roles: [], percent: ' 100 ' }, ALL)).toEqual({
      rules: { percent: 100 },
    });
  });

  it.each(['101', '-1', '2.5', '1e2', 'ten'])('refuses the percentage %s', (percent) => {
    expect(parseRules({ storeIds: [], roles: [], percent }, ALL)).toHaveProperty('percentError');
  });

  it('leaves out, and does not check, what the flag cannot honour', () => {
    const draft = { storeIds: ['a'], roles: ['ADMIN' as const], percent: 'ten' };
    expect(parseRules(draft, ['storeIds'])).toEqual({ rules: { storeIds: ['a'] } });
    expect(parseRules(draft, [])).toEqual({ rules: {} });
  });

  it('refuses more cafés than the server takes', () => {
    const storeIds = Array.from({ length: 101 }, (_, i) => String(i));
    expect(parseRules({ storeIds, roles: [], percent: '' }, ALL)).toHaveProperty('storesError');
  });
});

describe('flagSummary', () => {
  it('counts a flag with damaged rules as off, whatever its switch says', () => {
    expect(flagSummary([flag('a', true), flag('b', false), flag('c', true, null)])).toBe(
      '1 on · 2 off',
    );
  });
});

describe('sortFlags', () => {
  it('puts damaged rules first, then goes by the shown name, without touching the input', () => {
    // "modifiers" is shown as "Dish options", so it sorts before "Pre-orders".
    const flags = [flag('order_windows', true), flag('modifiers', true), flag('zeta', true, null)];
    expect(sortFlags(flags).map((f) => f.key)).toEqual(['zeta', 'modifiers', 'order_windows']);
    expect(flags[0]!.key).toBe('order_windows');
  });
});
