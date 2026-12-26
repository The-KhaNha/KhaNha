/**
 * How recent an authenticator code must be to stand as the second step of a weighty owner action (deleting a branch or
 * a chain). An `aal2` session alone is not enough: it may have entered its code hours ago, and the action asks for one
 * now (the user's decision, 26 December 2026).
 */
export const STEP_UP_MAX_AGE_SECONDS = 300;

/**
 * When this session last entered an authenticator code: the newest `totp` entry of the access token's `amr` (seconds
 * since epoch), or undefined. The token is signed, and `totp` is written only by an authenticator check (unlike `otp`,
 * which an emailed and a texted code share).
 */
export function totpAtOf(amr: unknown): number | undefined {
  if (!Array.isArray(amr)) return undefined;
  let newest: number | undefined;
  for (const entry of amr) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { method, timestamp } = entry as { method?: unknown; timestamp?: unknown };
    if (
      method === 'totp' &&
      typeof timestamp === 'number' &&
      (newest === undefined || timestamp > newest)
    )
      newest = timestamp;
  }
  return newest;
}

/** Whether an authenticator code entered at `totpAt` still counts as the step-up at `nowMs`. */
export const isFreshStepUp = (totpAt: number | undefined, nowMs: number): boolean =>
  totpAt !== undefined && nowMs / 1000 - totpAt <= STEP_UP_MAX_AGE_SECONDS;
