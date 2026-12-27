import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as AuthService from '../../src/services/auth.service';
import { STEP_UP_FACTOR_MIN_AGE_SECONDS, STEP_UP_MAX_AGE_SECONDS } from '../../src/domain/stepUp';

const now = 1_900_000_000 * 1000;
const at = (secondsAgo: number) => now / 1000 - secondsAgo;
const factorCreated = { at: new Date(now - (STEP_UP_FACTOR_MIN_AGE_SECONDS + 60) * 1000) };

// An owner with an authenticator deletes a branch only with a code entered just now: an aal2 session from an earlier
// sign-in is refused (MFA_REQUIRED), so the client asks for a fresh code (the user's decision, 26 December 2026).
vi.mock('../../src/utils/supabase', () => ({
  supabaseAdmin: {
    auth: {
      admin: {
        mfa: {
          listFactors: async () => ({
            data: {
              factors: [
                {
                  factor_type: 'totp',
                  status: 'verified',
                  created_at: factorCreated.at.toISOString(),
                },
              ],
            },
            error: null,
          }),
        },
      },
    },
  },
  raisedByDatabase: () => null,
}));

let confirmSecondStep: typeof AuthService.confirmSecondStep;
beforeAll(async () => {
  // The setup file has loaded the real client already: reload, so the service gets the fake one.
  vi.resetModules();
  ({ confirmSecondStep } = await import('../../src/services/auth.service.js'));
});

describe('confirmSecondStep for an account with an authenticator', () => {
  beforeEach(() => {
    factorCreated.at = new Date(now - (STEP_UP_FACTOR_MIN_AGE_SECONDS + 60) * 1000);
  });

  it('passes with an authenticator code entered within the step-up window', async () => {
    await expect(
      confirmSecondStep({ id: 'u1', totpAt: at(STEP_UP_MAX_AGE_SECONDS) }, undefined, now),
    ).resolves.toBeUndefined();
  });

  it('refuses an older aal2 sign-in, and one with no authenticator entry, even with an emailed code', async () => {
    for (const user of [{ id: 'u1', totpAt: at(3600) }, { id: 'u1' }])
      await expect(confirmSecondStep(user, '123456', now)).rejects.toMatchObject({
        code: 'MFA_REQUIRED',
      });
  });

  // Security scan 27 December 2026, F3: a session holding only the password can enroll an authenticator and pass it
  // at once. A new one stands for nothing, so the emailed code is asked for.
  it('asks for the emailed code when the only authenticator was enrolled just now, despite a fresh code from it', async () => {
    factorCreated.at = new Date(now - 60_000);
    await expect(
      confirmSecondStep({ id: 'u1', totpAt: at(10) }, undefined, now),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', details: { field: 'code' } });
  });
});
