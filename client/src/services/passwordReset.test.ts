import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestPasswordReset, resetPassword } from './auth';

const auth = vi.hoisted(() => ({
  resetPasswordForEmail: vi.fn(),
  verifyOtp: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
}));
// The client that holds this browser's session: a reset must never use it.
const stored = vi.hoisted(() => ({
  resetPasswordForEmail: vi.fn(),
  verifyOtp: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock('../lib/supabase', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/supabase')>()),
  getSupabase: () => Promise.resolve({ auth: stored }),
  isolatedSupabase: () => Promise.resolve({ auth }),
}));

const ok = { data: {}, error: null };
const authError = (code: string) => ({
  data: {},
  error: { name: 'AuthApiError', code, status: 400, message: code },
});

describe('password reset (P15 PR 02)', () => {
  beforeEach(() => {
    for (const fn of [...Object.values(auth), ...Object.values(stored)])
      fn.mockReset().mockResolvedValue(ok);
  });

  it('verifies the code as a recovery, sets the password, then ends the code session', async () => {
    await resetPassword('a@b.co', '123456', 'newpass1');
    expect(auth.verifyOtp).toHaveBeenCalledWith({
      email: 'a@b.co',
      token: '123456',
      type: 'recovery',
    });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'newpass1' });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  // On the stored client, a session another tab saved between the two calls would get the new password.
  it("never uses the client that holds this browser's session", async () => {
    await resetPassword('a@b.co', '123456', 'newpass1');
    expect(stored.verifyOtp).not.toHaveBeenCalled();
    expect(stored.updateUser).not.toHaveBeenCalled();
    expect(stored.signOut).not.toHaveBeenCalled();
  });

  it('a wrong or expired code is CODE_INVALID, and no password is set', async () => {
    auth.verifyOtp.mockResolvedValue(authError('otp_expired'));
    await expect(resetPassword('a@b.co', '000000', 'newpass1')).rejects.toMatchObject({
      code: 'CODE_INVALID',
    });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  // Left open after a refused password, the code's session would still be live on the server.
  it('a sign-out that never answers does not hold the reset', async () => {
    auth.signOut.mockReturnValue(new Promise(() => {}));
    await expect(resetPassword('a@b.co', '123456', 'newpass1')).resolves.toBeUndefined();
  });

  it('a password that cannot be set still ends the code session', async () => {
    auth.updateUser.mockResolvedValue(authError('same_password'));
    await expect(resetPassword('a@b.co', '123456', 'oldpass1')).rejects.toMatchObject({
      code: 'SAME_PASSWORD',
    });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('an account with an authenticator is told why, not "something went wrong"', async () => {
    auth.updateUser.mockResolvedValue(authError('insufficient_aal'));
    await expect(resetPassword('a@b.co', '123456', 'newpass1')).rejects.toMatchObject({
      code: 'MFA_REQUIRED',
    });
  });

  it('asking too often is RATE_LIMITED', async () => {
    stored.resetPasswordForEmail.mockResolvedValue(authError('over_email_send_rate_limit'));
    await expect(requestPasswordReset('a@b.co')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
  });
});
