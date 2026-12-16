import { describe, expect, it } from 'vitest';
import { flagLimit, flagName } from './flagRules';

describe('flagName', () => {
  it('names the shipped flags in plain words, and reads any other from its key', () => {
    expect(['modifiers', 'pickup_qr', 'notifications_push'].map(flagName)).toEqual([
      'Dish options',
      'Pickup code check',
      'Phone notifications',
    ]);
    expect(flagName('order_windows')).toBe('Order windows');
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
