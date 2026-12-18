import type { AuthError, Session } from '@supabase/supabase-js';
import type { User } from '../types/api';
import { clearStoredSession } from '../lib/supabase';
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
 * one. The code's session is dropped again when the password cannot be set, so a failed reset never leaves this device
 * signed in without one; the caller then signs in with the new password.
 */
export async function resetPassword(email: string, code: string, password: string): Promise<void> {
  const supabase = await loadSupabase();
  const verified = await supabase.auth.verifyOtp({ email, token: code, type: 'recovery' });
  if (verified.error) throw describeAuthError(verified.error);
  const updated = await supabase.auth.updateUser({ password });
  if (updated.error) {
    await supabase.auth.signOut({ scope: 'local' });
    throw describeAuthError(updated.error);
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
