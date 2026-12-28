import { createClient, type AuthError } from '@supabase/supabase-js';
import type { RegisterInput, UpdateMeInput } from '../schemas/auth.schema';
import type { AuthUser, RequestContext } from '../types/auth';
import {
  accountInUse,
  AppError,
  codeInvalid,
  emailProofInvalid,
  rateLimited,
  IntegrationError,
  mfaRequired,
  notFound,
  phoneTaken,
  validationError,
  type AccountInUseReason,
  unauthorized,
} from '../utils/errors';
import { env } from '../utils/env';
import { isFreshStepUp, isSettledFactor } from '../domain/stepUp';
import { logger } from '../utils/logger';
import type { ProfileWithStanding } from '../utils/serializers';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';
import { audited } from './team.service';

/**
 * Creates a Supabase Auth user; the on_auth_user_created trigger turns it into a CUSTOMER profile.
 * Signing in happens in the browser with supabase-js, straight after this returns.
 *
 * Registration goes through the API (not supabase.auth.signUp in the browser) so the same zod rules as before
 * apply, and so the account is usable at once: it is created already confirmed, and no email is sent.
 */
export async function register(input: RegisterInput): Promise<ProfileWithStanding> {
  await assertPhoneFree(input.phone);
  const { data, error } = await supabaseAdmin.auth.admin.createUser({
    email: input.email,
    password: input.password,
    email_confirm: true,
    user_metadata: { name: input.name, phone: input.phone },
  });
  if (error) throw describeAuthError(error);
  return getProfile(data.user.id);
}

/**
 * One person, one phone (the user, 18 and 28 December 2026): a number another account has verified cannot be signed up
 * with, switched to or sent a code. A verified number is the limit on throwaway accounts (no per-address limit: a
 * canteen shares one address). An admin's number never counts: admins do not verify one. `phone` is stored form, `+…`.
 * The final say is handle_phone_confirmed's, under its lock; this only refuses early, with words.
 */
export async function assertPhoneFree(phone: string, exceptUserId?: string): Promise<void> {
  // A verified number is always stored `+<country code>…` (Supabase Auth confirmed it), so 0091… typed with the
  // international prefix is compared as +91… (the stored form keeps what was typed: schemas/common.ts withCountryCode).
  const verifiedForm = phone.replace(/^\+00/, '+');
  let holders = supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('phone', verifiedForm)
    .neq('role', 'ADMIN')
    .not('phone_verified_at', 'is', null)
    .limit(1);
  if (exceptUserId) holders = holders.neq('id', exceptUserId);
  const { data } = await holders.throwOnError();
  if (data.length > 0) throw phoneTaken();
}

/** The profile with the stores the account works at and the brands it owns, for UserDto. */
export async function getProfile(id: string): Promise<ProfileWithStanding> {
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select(
      '*, memberships:store_memberships!store_memberships_user_id_fkey(role, store:stores!inner(id, slug, name, staff_can_edit_stock)), brands!brands_owner_id_fkey(id, name, slug)',
    )
    .eq('id', id)
    .maybeSingle()
    .throwOnError();
  if (!profile) throw notFound('Account not found.');
  return profile;
}

/**
 * A PostgREST filter: the account's sessions were not revoked after this token was issued (requireAuth's own test, in
 * whole seconds as `iat` is), so the write matches no row once a reclaim has landed, even after requireAuth passed.
 */
export function notRevokedSince(issuedAt: number): string {
  return `sessions_revoked_at.is.null,sessions_revoked_at.lt."${new Date((issuedAt + 1) * 1000).toISOString()}"`;
}

/**
 * PATCH /api/me: the caller's own row only. The headers name who and which request, as on every profile write; the
 * audit trigger records role changes alone, so no phone number is kept in audit_log.
 */
export async function updateMe(
  { id, issuedAt }: Pick<AuthUser, 'id' | 'issuedAt'>,
  { phone }: UpdateMeInput,
  ctx: RequestContext,
): Promise<ProfileWithStanding> {
  // Only a changed number is written, and it is not verified: a linked WhatsApp chat (or P15's code) showed the old
  // one was theirs, not this one. The same number again changes nothing.
  await assertPhoneFree(phone, id);
  let write = supabaseAdmin
    .from('profiles')
    .update({ phone, phone_verified_at: null })
    .eq('id', id)
    .or(`phone.is.null,phone.neq."${phone}"`);
  if (issuedAt !== undefined) write = write.or(notRevokedSince(issuedAt));
  const { data: written } = await audited(write.select('id'), ctx).throwOnError();
  if (written.length === 0 && issuedAt !== undefined && (await revokedSince(id, issuedAt)))
    throw unauthorized('Your session has expired. Please sign in again.');
  return getProfile(id);
}

/** Whether the account's sessions were revoked after a token issued at `issuedAt` (as requireAuth decides). */
async function revokedSince(id: string, issuedAt: number): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('sessions_revoked_at')
    .eq('id', id)
    .single()
    .throwOnError();
  return (
    data.sessions_revoked_at !== null &&
    issuedAt < Math.floor(Date.parse(data.sessions_revoked_at) / 1000)
  );
}

/**
 * POST /api/me/email/verified (P15 part 03): the emailed code is checked here with Supabase Auth, for the profile's own
 * address, so the inbox is what proves it. The token's `amr` is not trusted: Supabase Auth writes the same `otp` for a
 * phone code, so a sign-in by phone would pass for an email proof. A repeat is 200 and changes nothing. (Google proves
 * an address in the database instead, handle_google_identity.)
 */
export async function verifyEmail(
  id: string,
  code: string,
  ctx: RequestContext,
): Promise<ProfileWithStanding> {
  const profile = await getProfile(id);
  if (profile.email_verified_at) return profile;
  await checkEmailCode(id, profile.email, code);

  const { data: marked } = await supabaseAdmin
    .rpc('mark_email_verified', {
      p_user_id: id,
      p_email: profile.email,
      p_method: 'otp',
      p_actor: ctx.actor,
      p_request_id: ctx.requestId,
    })
    .throwOnError();
  const updated = await getProfile(id);
  // false: the address changed after the proof was read (stale proof), or a concurrent repeat verified it first.
  const sameAddress = updated.email.toLowerCase() === profile.email.toLowerCase();
  if (!marked && !(updated.email_verified_at && sameAddress)) throw emailProofInvalid();
  return updated;
}

/**
 * How long the API's own code check holds email_code_checks: the code's whole life (`[auth.email] otp_expiry`), so a
 * Supabase Auth answer however late still finds it. The row names that code only, so a long hold spares nothing else.
 */
const EMAIL_CODE_CHECK_SECONDS = 600;

/**
 * Spends the emailed code with Supabase Auth on a client of its own (never the shared admin client, whose session it
 * would take), then ends the session the code opened: only the proof is wanted. A code for another account proves
 * nothing for this one.
 */
async function checkEmailCode(id: string, email: string, code: string): Promise<void> {
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  // Spending the code looks to the database like an owner taking the account back (handle_inbox_code_proved), which
  // would end this person's own sessions and clear their password: the row says the API is checking this very code, so
  // another check's, or a squatter's wrong one, exempts nothing (hold_email_code_check).
  const { data: held } = await supabaseAdmin
    .rpc('hold_email_code_check', {
      p_user_id: id,
      p_code: code,
      p_seconds: EMAIL_CODE_CHECK_SECONDS,
    })
    .throwOnError();
  const { data, error } = await client.auth
    .verifyOtp({ email, token: code, type: 'email' })
    .finally(() =>
      supabaseAdmin
        .from('email_code_checks')
        .delete()
        .eq('user_id', id)
        .eq('token_hash', held ?? ''),
    );
  if (error) throw emailCodeError(error);
  if (data.session) {
    await supabaseAdmin.auth.admin.signOut(data.session.access_token, 'local').catch(() => {
      // The session expires with its token anyway; the proof stands.
    });
  }
  if (data.user?.id !== id) throw emailProofInvalid();
}

/**
 * What a refused email code tells the person. Supabase Auth's own rate limit (it counts code checks per address, and
 * every check comes from this server) is a wait, never a wrong code; an unreachable Supabase Auth is retried.
 */
export function emailCodeError(error: AuthError): Error {
  if (error.name === 'AuthRetryableFetchError')
    return new IntegrationError('supabase', 'verify', true, { cause: error });
  if (error.status === 429 || error.code === 'over_request_rate_limit')
    return rateLimited('supabase-auth', 'ip', EMAIL_CODE_RETRY_SECONDS, true);
  // Supabase Auth failed to judge the code at all: a retry, never "wrong code".
  if ((error.status ?? 0) >= 500)
    return new IntegrationError('supabase', 'verify', true, { cause: error });
  return codeInvalid();
}

/** How long a person is asked to wait when Supabase Auth's own code-check limit refused (its window is minutes). */
const EMAIL_CODE_RETRY_SECONDS = 60;

/**
 * The second step before a weighty owner action (deleting a branch or a chain): an account with a verified
 * authenticator at least STEP_UP_FACTOR_MIN_AGE_SECONDS old must have entered its code in the last STEP_UP_MAX_AGE_SECONDS (an `aal2` token whose `amr` says so;
 * an older sign-in, or an emailed code, which the authenticator is meant to outrank, is MFA_REQUIRED, and the client
 * asks for a fresh code); any other account proves its inbox with an emailed code,
 * checked here as POST /me/email/verified checks it. No code yet is 400 with `field: code`, which tells the client to
 * ask for one; a wrong or expired one is CODE_INVALID. The route carries the email-code limiters.
 */
export async function confirmSecondStep(
  user: Pick<AuthUser, 'id' | 'totpAt'>,
  code: string | undefined,
  now = Date.now(),
): Promise<void> {
  const { data, error } = await supabaseAdmin.auth.admin.mfa.listFactors({ userId: user.id });
  if (error) throw new IntegrationError('supabase-auth', 'listFactors', true, { cause: error });
  const settled = data.factors.some(
    (f) =>
      f.factor_type === 'totp' && f.status === 'verified' && isSettledFactor(f.created_at, now),
  );
  if (settled) {
    if (isFreshStepUp(user.totpAt, now)) return;
    throw mfaRequired();
  }
  if (code === undefined) throw validationError('Enter the 6-digit code we emailed you.', 'code');
  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('email')
    .eq('id', user.id)
    .single()
    .throwOnError();
  await checkEmailCode(user.id, profile.email, code);
}

/**
 * DELETE /api/me (ROADMAP P9.4): delete_own_account removes what identifies the person and refuses while the account
 * is still needed; from its commit requireAuth refuses the account everywhere. Then the auth user is soft-deleted
 * (GoTrue obfuscates its email, ends its sessions and frees the address). When Supabase Auth fails here, the deletion
 * stands: `q_accounts` carries out the same soft delete from the account.deleted event, retrying until it lands.
 * Returns whether the auth user was deleted now.
 */
export async function deleteAccount(id: string, ctx: RequestContext): Promise<boolean> {
  try {
    await supabaseAdmin
      .rpc('delete_own_account', { p_user_id: id, p_actor: ctx.actor, p_request_id: ctx.requestId })
      .throwOnError();
  } catch (err) {
    const refused = raisedByDatabase(err, 'ACCOUNT_IN_USE');
    if (refused) throw accountInUse(refused.reason as AccountInUseReason);
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Account not found.');
    throw err;
  }
  try {
    await softDeleteAuthUser(id);
    return true;
  } catch (err) {
    if (err instanceof IntegrationError) return false;
    throw err;
  }
}

/**
 * Soft-deletes the auth user of a deleted profile; one already gone is done, so a repeat (the API's attempt, then the
 * worker's) changes nothing. A Supabase Auth failure is a retryable IntegrationError.
 */
export async function softDeleteAuthUser(id: string): Promise<void> {
  const { data, error: readError } = await supabaseAdmin.auth.admin.getUserById(id);
  if (readError?.status === 404 || data.user?.deleted_at) return;
  if (readError)
    throw new IntegrationError('supabase-auth', 'getUserById', true, { cause: readError });
  const { error } = await supabaseAdmin.auth.admin.deleteUser(id, true);
  if (error) throw new IntegrationError('supabase-auth', 'deleteUser', true, { cause: error });
}

/** Under the browser's request timeout (15 s by default): an order that stands must not wait on an optional save. */
const PHONE_SAVE_TIMEOUT_MS = 5000;

/**
 * The number an account ordered with becomes its profile's when it had none; never over an existing one. The order
 * already stands, so a failure here is logged, not thrown: the next order saves it.
 */
export async function saveFirstPhone(
  { id, issuedAt }: Pick<AuthUser, 'id' | 'issuedAt'>,
  phone: string,
  ctx: RequestContext,
): Promise<void> {
  let write = supabaseAdmin.from('profiles').update({ phone }).eq('id', id).is('phone', null);
  // A reclaimed account's old session saves nothing (nothing to tell it: the order already stands).
  if (issuedAt !== undefined) write = write.or(notRevokedSince(issuedAt));
  const { error } = await audited(write, ctx).abortSignal(
    AbortSignal.timeout(PHONE_SAVE_TIMEOUT_MS),
  );
  // The code alone: a refused row's error details quote its values, the phone and email included. A timeout or a
  // network failure comes back as an error with an empty code.
  if (error)
    logger.warn(
      { userId: id, requestId: ctx.requestId, code: error.code || 'UNREACHABLE' },
      'Order phone not saved to the profile',
    );
}

function describeAuthError(error: AuthError): Error {
  switch (error.code) {
    case 'email_exists':
    case 'user_already_exists':
      return new AppError(
        409,
        'EMAIL_TAKEN',
        'An account with this email already exists. Try signing in.',
        { field: 'email' },
      );
    case 'email_address_invalid':
      return validationError('Please enter a valid email address.', 'email');
    case 'weak_password':
      return validationError(error.message, 'password');
    default:
      return error;
  }
}
