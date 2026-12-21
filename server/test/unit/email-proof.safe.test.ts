import { describe, expect, it } from 'vitest';
import { EMAIL_PROOF_MAX_AGE_SECONDS, emailProof } from '../../src/domain/emailProof';

const NOW = 1_800_000_000;
const EMAIL = 'ann@example.test';
const claims = (amr: unknown, extra: Record<string, unknown> = {}) => ({
  email: EMAIL,
  amr,
  ...extra,
});

describe('emailProof (P15 part 03)', () => {
  it('takes a fresh emailed code for the profile address, whatever its case', () => {
    expect(
      emailProof(claims([{ method: 'otp', timestamp: NOW - 5 }]), 'Ann@Example.test', NOW),
    ).toBe('otp');
  });

  it('refuses a password sign-in, a token without amr, and a malformed one', () => {
    expect(emailProof(claims([{ method: 'password', timestamp: NOW }]), EMAIL, NOW)).toBeNull();
    expect(emailProof({ email: EMAIL }, EMAIL, NOW)).toBeNull();
    expect(emailProof(claims('otp'), EMAIL, NOW)).toBeNull();
    expect(emailProof(claims([null, { method: 'otp' }]), EMAIL, NOW)).toBeNull();
  });

  it('refuses a code older than the window, and one far in the future', () => {
    const at = (timestamp: number) =>
      emailProof(claims([{ method: 'otp', timestamp }]), EMAIL, NOW);
    expect(at(NOW - EMAIL_PROOF_MAX_AGE_SECONDS)).toBe('otp');
    expect(at(NOW - EMAIL_PROOF_MAX_AGE_SECONDS - 1)).toBeNull();
    expect(at(NOW + 60)).toBe('otp');
    expect(at(NOW + 61)).toBeNull();
  });

  it('refuses a token for another address', () => {
    expect(
      emailProof(claims([{ method: 'otp', timestamp: NOW }]), 'bob@example.test', NOW),
    ).toBeNull();
    expect(emailProof({ amr: [{ method: 'otp', timestamp: NOW }] }, EMAIL, NOW)).toBeNull();
  });

  it('takes Google only when the account holds a google identity', () => {
    const oauth = [{ method: 'oauth', timestamp: NOW }];
    expect(
      emailProof(claims(oauth, { app_metadata: { providers: ['email', 'google'] } }), EMAIL, NOW),
    ).toBe('oauth');
    expect(
      emailProof(claims(oauth, { app_metadata: { providers: ['github'] } }), EMAIL, NOW),
    ).toBeNull();
    expect(emailProof(claims(oauth), EMAIL, NOW)).toBeNull();
  });

  it('looks past an older method to a fresh proof', () => {
    const amr = [
      { method: 'password', timestamp: NOW - 9999 },
      { method: 'otp', timestamp: NOW - 1 },
    ];
    expect(emailProof(claims(amr), EMAIL, NOW)).toBe('otp');
  });
});
