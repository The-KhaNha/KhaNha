import { z } from 'zod';

/** POST /api/cart-handoffs/claim: the token from the chat's link (newHandoffToken: 32 URL-safe characters). */
export const claimCartHandoffSchema = z.object({
  token: z.string('token is required.').regex(/^[A-Za-z0-9_-]{32}$/, 'This link is not valid.'),
});
export type ClaimCartHandoffInput = z.infer<typeof claimCartHandoffSchema>;
