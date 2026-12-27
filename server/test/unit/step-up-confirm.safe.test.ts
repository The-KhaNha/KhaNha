import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as AuthService from '../../src/services/auth.service';
import { STEP_UP_MAX_AGE_SECONDS } from '../../src/domain/stepUp';

// An owner with an authenticator deletes a branch only with a code entered just now: an aal2 session from an earlier
// sign-in is refused (MFA_REQUIRED), so the client asks for a fresh code (the user's decision, 26 December 2026).
vi.mock('../../src/utils/supabase', () => ({
  supabaseAdmin: {
    auth: {
      admin: {
        mfa: {
          listFactors: async () => ({
            data: { factors: [{ factor_type: 'totp', status: 'verified' }] },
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
  const now = 1_900_000_000 * 1000;
  const at = (secondsAgo: number) => now / 1000 - secondsAgo;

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
});
