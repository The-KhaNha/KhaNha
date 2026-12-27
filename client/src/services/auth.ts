import type { AuthError, Session } from '@supabase/auth-js';
import type { User } from '../types/api';
import { clearStoredSession, isolatedSupabase, oauthSupabase } from '../lib/supabase';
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

/** A reset code that was proved: its session sets the new password, once, or is ended unused. */
export interface PasswordReset {
  setPassword(password: string): Promise<void>;
  /** Ends the code's session without setting a password (the person left the page). Safe to call twice. */
  end(): void;
}

/**
 * Proves the inbox with the emailed code (the reset's first step; the new password is asked for only after it, the user
 * 22 December 2026). It runs on a client of its own whose session is in memory: the password is set on the account the
 * code proved, whatever another tab signs in meanwhile, and the code's session never signs this device in. Supabase
 * Auth ends every other session of the account when its password changes (checked against the local stack), so a reset
 * also locks out whoever knew the old one. A password the server refuses can be tried again on the same proved code;
 * the session is ended once the password is set, or by `end()`. The caller then signs in with the new password.
 */
export async function verifyResetCode(email: string, code: string): Promise<PasswordReset> {
  // Loads the auth client, or fails as every sign-in does; the client of its own then comes from the loaded module.
  await loadSupabase();
  const supabase = await isolatedSupabase();
  const verified = await supabase.auth.verifyOtp({ email, token: code, type: 'recovery' });
  if (verified.error) throw describeAuthError(verified.error);
  let ended = false;
  // Not awaited: a /logout that never answers must not hold the page.
  const end = () => {
    if (ended) return;
    ended = true;
    void supabase.auth.signOut({ scope: 'local' });
  };
  return {
    async setPassword(password: string) {
      const updated = await supabase.auth.updateUser({ password });
      if (updated.error) throw describeAuthError(updated.error);
      end();
    },
    end,
  };
}

/**
 * Emails a 6-digit code to the account's own address (P15 part 03). Never makes an account: shouldCreateUser is off,
 * and the before_user_created hook refuses one anyway.
 */
export async function sendEmailCode(email: string): Promise<void> {
  const supabase = await loadSupabase();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false },
  });
  if (error) throw describeAuthError(error);
}

/**
 * Enters the code of the account's authenticator app, which upgrades this sign-in to aal2 (supabase-js keeps the new
 * session), for a step that asks for it (MFA_REQUIRED). A wrong or expired code is CODE_INVALID.
 */
export async function verifyAuthenticatorCode(code: string): Promise<void> {
  const mfa = (await loadSupabase()).auth.mfa;
  const { data, error: listError } = await mfa.listFactors();
  if (listError) throw describeAuthError(listError);
  const factor = data.totp.find((f) => f.status === 'verified');
  if (!factor) throw new ApiError(400, 'CODE_INVALID', 'That code is wrong or has expired.');
  const { error } = await mfa.challengeAndVerify({ factorId: factor.id, code });
  if (!error) return;
  // Supabase refuses a wrong code with a 4xx: the same words as a wrong emailed code. Anything else says what it is.
  if (
    error.status !== undefined &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 429
  )
    throw new ApiError(400, 'CODE_INVALID', 'That code is wrong or has expired.');
  throw describeAuthError(error);
}

/**
 * Proves the inbox with the emailed code: the server checks it with Supabase Auth for the account's own address (a
 * session's own `otp` proves nothing, since a phone code looks the same). 400 CODE_INVALID for a wrong or expired one.
 */
export function verifyEmailCode(code: string): Promise<{ user: User }> {
  return request<{ user: User }>('/me/email/verified', { method: 'POST', body: { code } });
}

/**
 * Starts proving a phone number (P15 part 07): Supabase Auth sends a 6-digit code to it on WhatsApp (its Send SMS hook
 * calls the API). The number is the account's only once the code is entered (confirmPhoneChange). 409 PHONE_TAKEN
 * when another account holds it.
 */
export async function requestPhoneChange(phone: string): Promise<void> {
  const supabase = await loadSupabase();
  const { error } = await supabase.auth.updateUser({ phone });
  if (error) throw describeAuthError(error);
}

/** Another code for a phone change already asked for. */
export async function resendPhoneCode(phone: string): Promise<void> {
  const supabase = await loadSupabase();
  const { error } = await supabase.auth.resend({ type: 'phone_change', phone });
  if (error) throw describeAuthError(error);
}

/** The WhatsApp code of a phone change: the number becomes the account's, verified (a database trigger copies it). */
export async function confirmPhoneChange(phone: string, code: string): Promise<void> {
  const supabase = await loadSupabase();
  const { error } = await supabase.auth.verifyOtp({ phone, token: code, type: 'phone_change' });
  if (error) throw describeAuthError(error);
}

/**
 * Starts changing the account's email (P15 part 04). With double_confirm_changes on, the current and the new address
 * each get a code; the change lands once both are entered (confirmEmailChange).
 */
export async function requestEmailChange(newEmail: string): Promise<void> {
  const supabase = await loadSupabase();
  const { error } = await supabase.auth.updateUser({ email: newEmail });
  if (error) throw describeAuthError(error);
}

/**
 * One of the two codes of an email change, for the address it was sent to. True once the change has landed (the
 * second code): Supabase answers the first with no session.
 */
export async function confirmEmailChange(email: string, code: string): Promise<boolean> {
  const supabase = await loadSupabase();
  const { data, error } = await supabase.auth.verifyOtp({
    email,
    token: code,
    type: 'email_change',
  });
  if (error) throw describeAuthError(error);
  return data.session !== null;
}

/** Leaves for Google (P15 part 05); it comes back to /auth/callback, which must be in Supabase's redirect list. */
export async function startGoogleSignIn(): Promise<void> {
  await loadSupabase();
  const supabase = await oauthSupabase();
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}/auth/callback` },
  });
  if (error) throw describeAuthError(error);
}

/** Spends the code Google's redirect brought back, once; the session lands in the browser's storage. */
export async function finishGoogleSignIn(code: string): Promise<Session> {
  await loadSupabase();
  const supabase = await oauthSupabase();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) throw describeAuthError(error);
  return data.session;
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
    case 'email_exists':
      // The same words as sign-up's EMAIL_TAKEN.
      return new ApiError(
        409,
        'EMAIL_TAKEN',
        'An account with this email already exists. Try signing in.',
        {
          field: 'email',
        },
      );
    case 'phone_exists':
      return new ApiError(
        409,
        'PHONE_TAKEN',
        'This number is already verified on another account.',
        {
          field: 'phone',
        },
      );
    case 'sms_send_failed':
    case 'hook_timeout':
    case 'hook_timeout_after_retry':
      // The hook could not hand the code to WhatsApp (or refused: an admin, a number another account proved).
      return new ApiError(
        503,
        'CODE_NOT_SENT',
        "We couldn't send the code on WhatsApp. Check the number and try again.",
      );
    case 'email_address_invalid':
      return new ApiError(400, 'VALIDATION_ERROR', 'Please enter a valid email address.', {
        field: 'email',
      });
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
