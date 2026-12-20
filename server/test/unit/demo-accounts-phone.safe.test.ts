import { describe, expect, it } from 'vitest';
import { DEMO_ACCOUNTS } from '../../scripts/seed-data';
import { requiredPhoneField } from '../../src/schemas/common';

describe('DEMO_ACCOUNTS', () => {
  it.each(DEMO_ACCOUNTS.map((a) => [a.email, a.phone]))(
    '%s has a phone an order accepts',
    (_e, phone) => {
      expect(requiredPhoneField.safeParse(phone).success).toBe(true);
    },
  );
});
