import { describe, expect, it } from 'vitest';
import { isFreshStepUp, STEP_UP_MAX_AGE_SECONDS, totpAtOf } from '../../src/domain/stepUp';

describe('the step-up before deleting a branch or a chain', () => {
  it("reads the newest authenticator entry of the token's amr, and nothing else", () => {
    expect(
      totpAtOf([
        { method: 'password', timestamp: 900 },
        { method: 'totp', timestamp: 1000 },
        { method: 'totp', timestamp: 1200 },
        { method: 'otp', timestamp: 5000 },
      ]),
    ).toBe(1200);
    // An emailed or texted code is `otp`: never the authenticator.
    expect(totpAtOf([{ method: 'otp', timestamp: 5000 }])).toBeUndefined();
    for (const junk of [undefined, null, 'totp', [null], [{ method: 'totp', timestamp: '1200' }]])
      expect(totpAtOf(junk)).toBeUndefined();
  });

  it('counts an authenticator code only while it is recent: an old aal2 sign-in must enter a fresh one', () => {
    const now = 2_000_000 * 1000;
    expect(isFreshStepUp(2_000_000 - STEP_UP_MAX_AGE_SECONDS, now)).toBe(true);
    expect(isFreshStepUp(2_000_000 - STEP_UP_MAX_AGE_SECONDS - 1, now)).toBe(false);
    expect(isFreshStepUp(2_000_000 - 3600, now)).toBe(false);
    expect(isFreshStepUp(undefined, now)).toBe(false);
  });
});
