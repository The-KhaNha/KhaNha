import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { verifyPickup } from '../../src/services/pickup.service';
import { supabaseAdmin } from '../../src/utils/supabase';
import { codeMatches, parseQrPayload, pickupCode, qrPayload } from '../../src/utils/pickupCode';

const SECRET = 'a-test-secret-that-is-long-enough-0123';

describe('pickupCode', () => {
  it('is six digits, the same for the same order and secret, different for another secret', () => {
    const id = randomUUID();
    const code = pickupCode(id, SECRET);
    expect(code).toMatch(/^\d{6}$/);
    expect(pickupCode(id, SECRET)).toBe(code);
    expect(pickupCode(id, `${SECRET}-rotated`)).not.toBe(code);
  });

  it('spreads over the whole range, leading zeros kept', () => {
    const codes = Array.from({ length: 2000 }, () => pickupCode(randomUUID(), SECRET) ?? '');
    expect(new Set(codes).size).toBeGreaterThan(1990);
    expect(codes.every((code) => code.length === 6)).toBe(true);
  });

  it('is off (null) without a secret', () => {
    expect(pickupCode(randomUUID(), '')).toBeNull();
  });
});

describe('the QR payload', () => {
  it('round-trips, ignoring case and surrounding space', () => {
    const id = randomUUID();
    expect(
      parseQrPayload(` ${qrPayload(id, '012345').toUpperCase().replace('FP1', 'fp1')} `),
    ).toEqual({ orderId: id, code: '012345' });
  });

  it('refuses anything else', () => {
    for (const text of [
      '012345',
      'fp2:x:012345',
      `fp1:${randomUUID()}:12345`,
      `fp1:${randomUUID()}`,
      `fp1:${'-'.repeat(36)}:123456`,
    ])
      expect(parseQrPayload(text)).toBeNull();
  });
});

describe('codeMatches', () => {
  it('takes only the exact code, and nothing while codes are off', () => {
    const id = randomUUID();
    const code = pickupCode(id);
    // A staging run may have no secret: then every code is refused.
    if (code === null) return expect(codeMatches(id, '000000')).toBe(false);
    expect(codeMatches(id, code)).toBe(true);
    expect(codeMatches(id, `${code}0`)).toBe(false);
    expect(codeMatches(id, '')).toBe(false);
  });
});

// verifyPickup compares every candidate order, not only the first page: a ready order behind 500 others still opens.
const PAGE = 500;
const rows = { list: [] as { id: string; pickup_failed_attempts: number }[] };

const builder = (from = 0, to = Infinity): unknown => ({
  select: () => builder(from, to),
  eq: () => builder(from, to),
  or: () => builder(from, to),
  order: () => builder(from, to),
  limit: (n: number) => builder(0, n - 1),
  in: (_c: string, ids: string[]) => ({ throwOnError: async () => ({ data: ids }) }),
  range: (a: number, b: number) => builder(a, b),
  throwOnError: async () => ({ data: rows.list.slice(from, to === Infinity ? undefined : to + 1) }),
});

describe('verifyPickup paging', () => {
  afterEach(() => vi.restoreAllMocks());

  it('finds the matching order beyond the first page', async () => {
    const last = randomUUID();
    rows.list = Array.from({ length: PAGE + 1 }, (_, i) => ({
      id: i === PAGE ? last : randomUUID(),
      pickup_failed_attempts: 0,
    }));
    vi.spyOn(supabaseAdmin, 'from').mockImplementation(() => builder() as never);
    const ctx = { actor: 'u', requestId: 'r' } as never;
    await expect(verifyPickup('s', pickupCode(last) ?? '', ctx)).resolves.toEqual([last]);
  });
});
