import type { AuthError } from '@supabase/supabase-js';
import { emailProof } from '../domain/emailProof';
import type { RegisterInput, UpdateMeInput } from '../schemas/auth.schema';
import type { RequestContext } from '../types/auth';
import { AppError, emailProofInvalid, notFound, validationError } from '../utils/errors';
import { isUuid } from '../utils/ids';
import { logger } from '../utils/logger';
import type { ProfileWithStanding } from '../utils/serializers';
import { supabaseAdmin } from '../utils/supabase';
import { audited } from './team.service';

/**
 * Creates a Supabase Auth user; the on_auth_user_created trigger turns it into a CUSTOMER profile.
 * Signing in happens in the browser with supabase-js, straight after this returns.
 *
 * Registration goes through the API (not supabase.auth.signUp in the browser) so the same zod rules as before
 * apply, and so the account is usable at once: it is created already confirmed, and no email is sent.
 */
export async function register(input: RegisterInput): Promise<ProfileWithStanding> {
  const { data, error } = await supabaseAdmin.auth.admin.createUser({
    email: input.email,
    password: input.password,
    email_confirm: true,
    user_metadata: { name: input.name, phone: input.phone },
  });
  if (error) throw describeAuthError(error);
  return getProfile(data.user.id);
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
 * PATCH /api/me: the caller's own row only. The headers name who and which request, as on every profile write; the
 * audit trigger records role changes alone, so no phone number is kept in audit_log.
 */
export async function updateMe(
  id: string,
  { phone }: UpdateMeInput,
  ctx: RequestContext,
): Promise<ProfileWithStanding> {
  await audited(supabaseAdmin.from('profiles').update({ phone }).eq('id', id), ctx).throwOnError();
  return getProfile(id);
}

/**
 * POST /api/me/email/verified (P15 parts 03 and 05): the caller's token proves the profile's address (emailProof), so
 * it is recorded as verified. A repeat is 200 and changes nothing.
 *
 * A Google sign-in that proves an address never verified, on an account that has a password, may be its real owner
 * taking it back from whoever registered the address: that password and every other session are ended before the
 * address counts as proved. The owner, now signed in with Google, sets a password through forgot password if wanted.
 */
export async function verifyEmail(
  id: string,
  claims: Record<string, unknown>,
  ctx: RequestContext,
  now = Date.now(),
): Promise<ProfileWithStanding> {
  const profile = await getProfile(id);
  const method = emailProof(claims, profile.email, Math.floor(now / 1000));
  if (!method) throw emailProofInvalid();
  if (profile.email_verified_at) return profile;

  // The Google session itself is kept; the password and every other session end with the proof (the SQL function).
  const keepSession = method === 'oauth' && (await hasPassword(id)) ? sessionIdOf(claims) : null;
  await supabaseAdmin
    .rpc('mark_email_verified', {
      p_user_id: id,
      p_email: profile.email,
      p_method: method,
      ...(keepSession && { p_keep_session: keepSession }),
      p_actor: ctx.actor,
      p_request_id: ctx.requestId,
    })
    .throwOnError();
  return getProfile(id);
}

/** The token's session id; a Google token without one cannot be kept apart from the sessions ended. */
function sessionIdOf(claims: Record<string, unknown>): string {
  const id = claims.session_id;
  if (typeof id !== 'string' || !isUuid(id)) throw emailProofInvalid();
  return id;
}

/** Whether the account can sign in with a password: it holds Supabase's `email` identity. */
async function hasPassword(id: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.auth.admin.getUserById(id);
  if (error) throw error;
  return (data.user.identities ?? []).some((identity) => identity.provider === 'email');
}

/** Under the browser's request timeout (15 s by default): an order that stands must not wait on an optional save. */
const PHONE_SAVE_TIMEOUT_MS = 5000;

/**
 * The number an account ordered with becomes its profile's when it had none; never over an existing one. The order
 * already stands, so a failure here is logged, not thrown: the next order saves it.
 */
export async function saveFirstPhone(
  id: string,
  phone: string,
  ctx: RequestContext,
): Promise<void> {
  const { error } = await audited(
    supabaseAdmin.from('profiles').update({ phone }).eq('id', id).is('phone', null),
    ctx,
  ).abortSignal(AbortSignal.timeout(PHONE_SAVE_TIMEOUT_MS));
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
