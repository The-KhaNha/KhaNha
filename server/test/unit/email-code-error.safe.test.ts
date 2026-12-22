import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { emailCodeError } from '../../src/services/auth.service';
import { AppError, IntegrationError } from '../../src/utils/errors';

// P15 part 03: the server checks every email code with Supabase Auth from its own address, so Supabase's per-address
// limit is everyone's. Its refusal must read as a wait, never as a wrong code the person would type again.
describe('emailCodeError', () => {
  it("is a 429 to wait out when Supabase Auth's own limit refused", () => {
    const err = emailCodeError(new AuthApiError('Too many', 429, 'over_request_rate_limit'));
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).status).toBe(429);
    expect((err as AppError).code).toBe('RATE_LIMITED');
  });

  it('is a retry, not a wrong code, when Supabase Auth itself failed (5xx)', () => {
    expect(
      emailCodeError(new AuthApiError('Database error', 500, 'unexpected_failure')),
    ).toBeInstanceOf(IntegrationError);
  });

  it('is CODE_INVALID for a wrong or expired code, and a retry for an unreachable Supabase Auth', () => {
    const wrong = emailCodeError(new AuthApiError('Token has expired', 403, 'otp_expired'));
    expect((wrong as AppError).code).toBe('CODE_INVALID');
    expect(emailCodeError(new AuthRetryableFetchError('fetch failed', 0))).toBeInstanceOf(
      IntegrationError,
    );
  });
});
