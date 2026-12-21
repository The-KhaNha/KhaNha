import type { AuthError, Session } from '@supabase/supabase-js';
import type { User } from '../types/api';
import { clearStoredSession, isolatedSupabase } from '../lib/supabase';
import { ApiError, loadSupabase, request } from './api';

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  phone: string;
}

/** Signs in with Supabase Auth. Errors are ApiErrors with a message that is safe to show, like every API error. */
export async function signIn(email: string, password: string): Promise<Session> {
  const supabase = await loadSupabase();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw describeAuthError(error);
  return data.session;
}

/**
 * Ends the session on this device only (other devices stay signed in). Without supabase-js (its chunk failed to load)
 * there is no client in memory, so dropping the stored session is the whole local sign-out.
 */
export async function signOut(): Promise<void> {
  let supabase;
  try {
    supabase = await loadSupabase();
  } catch {
    clearStoredSession();
    return;
  }
  await supabase.auth.signOut({ scope: 'local' });
}

/** The API creates the account (already confirmed); the caller signs in afterwards. */
export function register(input: RegisterInput): Promise<{ user: User }> {
  return request<{ user: User }>('/auth/register', { method: 'POST', body: input, auth: false });
}

export function fetchMe(): Promise<{ user: User }> {
  return request<{ user: User }>('/auth/me');
}

/** Changes the account's phone number. */
export function updateMe(input: { phone: string }): Promise<{ user: User }> {
  return request<{ user: User }>('/me', { method: 'PATCH', body: input });
}

/**
 * Deletes the signed-in account (ROADMAP P9.4): a 204, or 409 ACCOUNT_IN_USE whose message says what still needs it.
 * The caller signs out locally afterwards; the server has already ended the account's sessions.
 */
export async function deleteMe(): Promise<void> {
  await request<null>('/me', { method: 'DELETE' });
}

/**
 * Emails a reset code. Supabase answers alike whether or not an account uses the address, so nothing here (or on the
 * page) says which.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const supabase = await loadSupabase();
  const { error } = await supabase.auth.resetPasswordForEmail(email);
  if (error) throw describeAuthError(error);
}

/**
 * Proves the inbox with the emailed code and sets the new password. Supabase Auth ends every other session of the
 * account when its password changes (checked against the local stack), so a reset also locks out whoever knew the old
 * one. It runs on a client of its own whose session is in memory: the password is set on the account the code proved,
 * whatever another tab signs in meanwhile, and the code's session never signs this device in. That session is ended
 * either way; the caller then signs in with the new password.
 */
export async function resetPassword(email: string, code: string, password: string): Promise<void> {
  // Loads supabase-js, or fails as every sign-in does; the client of its own then comes from the loaded module.
  await loadSupabase();
  const supabase = await isolatedSupabase();
  const verified = await supabase.auth.verifyOtp({ email, token: code, type: 'recovery' });
  if (verified.error) throw describeAuthError(verified.error);
  try {
    const updated = await supabase.auth.updateUser({ password });
    if (updated.error) throw describeAuthError(updated.error);
  } finally {
    // Not awaited: the outcome is already decided, and a /logout that never answers must not hold the page.
    void supabase.auth.signOut({ scope: 'local' });
  }
}

function describeAuthError(error: AuthError): ApiError {
  // The name check isAuthRetryableFetchError() does, without importing supabase-js's runtime into the entry chunk.
  if (error.name === 'AuthRetryableFetchError') {
    return new ApiError(
      0,
      'UNREACHABLE',
      "We couldn't reach the server. Check your connection and try again.",
    );
  }
  switch (error.code) {
    case 'invalid_credentials':
      // Same message for unknown email and wrong password so accounts cannot be enumerated.
      return new ApiError(401, 'INVALID_CREDENTIALS', 'Incorrect email or password.');
    case 'over_request_rate_limit':
    case 'over_email_send_rate_limit':
      return new ApiError(
        429,
        'RATE_LIMITED',
        'Too many attempts. Please wait a minute and try again.',
      );
    case 'otp_expired':
      // Supabase gives a wrong code and an expired one the same code.
      return new ApiError(400, 'CODE_INVALID', 'That code is wrong or has expired.');
    case 'same_password':
      return new ApiError(400, 'SAME_PASSWORD', 'That is already your password. Sign in with it.');
    case 'weak_password':
      return new ApiError(400, 'WEAK_PASSWORD', error.message);
    case 'insufficient_aal':
      // An account with an authenticator (an admin): the code alone may not change its password.
      return new ApiError(
        403,
        'MFA_REQUIRED',
        'This account uses an authenticator app, so its password cannot be reset here. Ask another admin.',
      );
    default:
      return new ApiError(
        error.status ?? 500,
        'INTERNAL',
        'Something went wrong. Please try again.',
      );
  }
}
