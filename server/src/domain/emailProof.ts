/**
 * How an access token proves its holder owns the account's email now (P15 part 03): Supabase Auth records each way the
 * session was signed into in the `amr` claim. An emailed code (verifyOtp type `email`) is `otp`. The proof must be fresh
 * and name the profile's address. Google proves an address in the database instead (handle_google_identity, as the
 * identity is added), so an `oauth` session proves nothing here.
 *
 * Supabase Auth writes `otp` for every 6-digit code it checks: an email code, an email change (which proves the new
 * inbox, so that is fine), but also a phone code (`sms`, `phone_change`). Phone codes are off today. P15 part 07, which
 * turns on `phone_change`, must tell its `otp` apart before it ships (e.g. refuse an `otp` within seconds of the
 * account's `phone_confirmed_at`), or a phone code would pass for an email proof here.
 */
export const EMAIL_PROOF_MAX_AGE_SECONDS = 10 * 60;

export type EmailProofMethod = 'otp';

interface Claims {
  email?: unknown;
  amr?: unknown;
}

/** The proof the token carries for `profileEmail` at `nowSeconds`, or null when it proves nothing. */
export function emailProof(
  claims: Claims,
  profileEmail: string,
  nowSeconds: number,
): EmailProofMethod | null {
  if (typeof claims.email !== 'string') return null;
  if (claims.email.toLowerCase() !== profileEmail.toLowerCase()) return null;
  if (!Array.isArray(claims.amr)) return null;
  for (const entry of claims.amr as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { method, timestamp } = entry as { method?: unknown; timestamp?: unknown };
    if (typeof timestamp !== 'number') continue;
    const age = nowSeconds - timestamp;
    // A minute's grace the other way: Supabase Auth's clock may run a little ahead of this server's.
    if (age < -60 || age > EMAIL_PROOF_MAX_AGE_SECONDS) continue;
    if (method === 'otp') return 'otp';
  }
  return null;
}
