import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AuthService from '../../src/services/auth.service';

// TODO 59 (the user, 28 December 2026): one person, one phone. A number another account has verified is refused when
// signing up or changing the number; an unverified one, an admin's or the caller's own is not. The fake applies the
// query's filters to these rows, so a filter dropped from the query fails here.
interface Row {
  id: string;
  phone: string;
  role: string;
  phone_verified_at: string | null;
}
const rows: Row[] = [];
const createUser = vi.fn();

function query() {
  const tests: ((row: Row) => boolean)[] = [];
  let max = Infinity;
  const builder = {
    select: () => builder,
    eq: (column: keyof Row, value: unknown) => (tests.push((r) => r[column] === value), builder),
    neq: (column: keyof Row, value: unknown) => (tests.push((r) => r[column] !== value), builder),
    not: (column: keyof Row, _op: 'is', _value: null) => (
      tests.push((r) => r[column] !== null),
      builder
    ),
    limit: (n: number) => ((max = n), builder),
    throwOnError: async () => ({
      data: rows.filter((r) => tests.every((t) => t(r))).slice(0, max),
    }),
  };
  return builder;
}

vi.mock('../../src/utils/supabase', () => ({
  supabaseAdmin: { from: () => query(), auth: { admin: { createUser } } },
  raisedByDatabase: () => null,
}));

let assertPhoneFree: typeof AuthService.assertPhoneFree;
let register: typeof AuthService.register;
beforeAll(async () => {
  // The setup file has loaded the real client already: reload, so the service gets the fake one.
  vi.resetModules();
  ({ assertPhoneFree, register } = await import('../../src/services/auth.service.js'));
});

const PHONE = '+919812345678';
const at = '2026-12-28T00:00:00Z';

describe('assertPhoneFree', () => {
  beforeEach(() => {
    rows.length = 0;
    createUser.mockReset();
  });

  it('refuses a number another account verified', async () => {
    rows.push({ id: 'holder', phone: PHONE, role: 'CUSTOMER', phone_verified_at: at });
    await expect(assertPhoneFree(PHONE)).rejects.toMatchObject({
      status: 409,
      code: 'PHONE_TAKEN',
      details: { field: 'phone' },
    });
    await expect(assertPhoneFree(PHONE, 'someone-else')).rejects.toMatchObject({
      code: 'PHONE_TAKEN',
    });
    // Typed with the international prefix: withCountryCode keeps it as +0091….
    await expect(assertPhoneFree('+00919812345678')).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
  });

  it("lets through an unverified holder, an admin's number and the caller's own", async () => {
    rows.push(
      { id: 'typed', phone: PHONE, role: 'CUSTOMER', phone_verified_at: null },
      { id: 'admin', phone: PHONE, role: 'ADMIN', phone_verified_at: at },
      { id: 'me', phone: PHONE, role: 'CUSTOMER', phone_verified_at: at },
    );
    await expect(assertPhoneFree(PHONE, 'me')).resolves.toBeUndefined();
    await expect(assertPhoneFree('+919800000000')).resolves.toBeUndefined();
  });

  it('register checks before any account exists', async () => {
    rows.push({ id: 'holder', phone: PHONE, role: 'CUSTOMER', phone_verified_at: at });
    await expect(
      register({ name: 'N', email: 'n@example.test', password: 'validpw1', phone: PHONE }),
    ).rejects.toMatchObject({ code: 'PHONE_TAKEN' });
    expect(createUser).not.toHaveBeenCalled();
  });
});
