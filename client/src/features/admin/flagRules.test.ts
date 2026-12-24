import { describe, expect, it } from 'vitest';
import type { FeatureFlag } from '../../types/api';
import { flagLimit, flagName, flagSummary, sortFlags } from './flagRules';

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

describe('flagLimit', () => {
  it('is null for everyone, and says who otherwise', () => {
    expect(flagLimit({})).toBeNull();
    expect(flagLimit(null)).toMatch(/^Off for everyone/);
    expect(flagLimit({ storeIds: ['a'] })).toBe('When on, only for 1 restaurant.');
    expect(flagLimit({ storeIds: ['a', 'b'], roles: ['CUSTOMER', 'ADMIN'], percent: 0 })).toBe(
      'When on, only for 2 restaurants, customer and admin accounts, 0% of signed-in people.',
    );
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
