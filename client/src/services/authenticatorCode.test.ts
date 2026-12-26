import { beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyAuthenticatorCode } from './auth';

const mfa = vi.hoisted(() => ({ listFactors: vi.fn(), challengeAndVerify: vi.fn() }));
vi.mock('../lib/supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/supabase')>()),
  getSupabase: () => Promise.resolve({ auth: { mfa } }),
}));

const verified = { data: { totp: [{ id: 'f1', status: 'verified' }] }, error: null };
const refused = (status: number, code = 'mfa_verification_failed') => ({
  data: null,
  error: { name: 'AuthApiError', code, status, message: code },
});

describe('verifyAuthenticatorCode (a delete that asks for the authenticator)', () => {
  beforeEach(() => {
    mfa.listFactors.mockReset().mockResolvedValue(verified);
    mfa.challengeAndVerify.mockReset().mockResolvedValue({ data: {}, error: null });
  });

  it("verifies the code against the account's verified factor", async () => {
    await verifyAuthenticatorCode('123456');
    expect(mfa.challengeAndVerify).toHaveBeenCalledWith({ factorId: 'f1', code: '123456' });
  });

  it('a wrong code is CODE_INVALID; a rate limit or an outage says what it is', async () => {
    mfa.challengeAndVerify.mockResolvedValueOnce(refused(422));
    await expect(verifyAuthenticatorCode('000000')).rejects.toMatchObject({ code: 'CODE_INVALID' });
    mfa.challengeAndVerify.mockResolvedValueOnce(refused(429, 'over_request_rate_limit'));
    await expect(verifyAuthenticatorCode('000000')).rejects.not.toMatchObject({
      code: 'CODE_INVALID',
    });
    mfa.challengeAndVerify.mockResolvedValueOnce(refused(500, 'unexpected_failure'));
    await expect(verifyAuthenticatorCode('000000')).rejects.not.toMatchObject({
      code: 'CODE_INVALID',
    });
  });

  it('an account with no verified factor cannot pass', async () => {
    mfa.listFactors.mockResolvedValueOnce({
      data: { totp: [{ id: 'f2', status: 'unverified' }] },
      error: null,
    });
    await expect(verifyAuthenticatorCode('123456')).rejects.toMatchObject({ code: 'CODE_INVALID' });
    expect(mfa.challengeAndVerify).not.toHaveBeenCalled();
  });
});
