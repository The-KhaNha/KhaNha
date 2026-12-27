import { z } from 'zod';
import {
  INVALID_CHARACTERS,
  isWellFormed,
  requiredPhoneField,
  typedText,
  visibleLength,
} from './common';
import { LIMITS } from './limits';

const email = z.string().trim().toLowerCase().email('Please enter a valid email address.');

/**
 * A new account's address. `.invalid` is reserved (RFC 2606) and holds no inbox; delete_own_account writes
 * `deleted-<id>@deleted.invalid` into a deleted profile, so an account registered under it would make that erasure fail
 * on the unique email (security scan 27 December 2026, F16).
 */
const newAccountEmail = email.refine(
  (value) => !value.endsWith('.invalid'),
  'Please enter a valid email address.',
);

export const registerSchema = z.object({
  name: typedText(LIMITS.nameMax, `Name must be at most ${LIMITS.nameMax} characters.`).refine(
    (value) => visibleLength(value) >= LIMITS.nameMin,
    `Name must be at least ${LIMITS.nameMin} characters.`,
  ),
  email: newAccountEmail,
  password: z
    .string()
    .min(LIMITS.password.min, `Password must be at least ${LIMITS.password.min} characters.`)
    .max(LIMITS.password.max, `Password must be at most ${LIMITS.password.max} characters.`)
    // Never trimmed (spaces inside a password are the owner's choice), but one of only spaces is no password at all.
    .refine((value) => value.trim().length > 0, 'Password cannot be only spaces.')
    .refine(isWellFormed, INVALID_CHARACTERS),
  phone: requiredPhoneField,
});

export type RegisterInput = z.infer<typeof registerSchema>;

/** PATCH /api/me. Required, so it changes a number and never clears one. */
export const updateMeSchema = z.object({ phone: requiredPhoneField });

export type UpdateMeInput = z.infer<typeof updateMeSchema>;

/** POST /api/me/email/verified (P15 part 03): the emailed 6-digit code, which the server checks with Supabase Auth. */
export const verifyEmailSchema = z.object({
  code: z.string('Enter the code from the email.').regex(/^\d{6}$/, 'The code is 6 digits.'),
});

export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;

/**
 * The Send SMS hook's call from Supabase Auth (P15 part 07). `sms.phone` is where the code goes (the new number for a
 * phone change), digits only; `metadata` and the rest of `user` are not read.
 */
export const authSmsHookSchema = z.object({
  user: z.object({ id: z.uuid() }),
  sms: z.object({
    otp: z.string().regex(/^\d{6}$/),
    phone: z
      .string()
      .regex(new RegExp(`^\\d{${LIMITS.phoneDigits.min},${LIMITS.phoneDigits.max}}$`)),
  }),
});

export type AuthSmsHookInput = z.infer<typeof authSmsHookSchema>;
