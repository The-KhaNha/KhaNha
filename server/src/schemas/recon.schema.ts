import { z } from 'zod';
import { Constants } from '../types/database';
import { typedText, visibleLength } from './common';
import { LIMITS } from './limits';

const { noteMax } = LIMITS.recon;

/** GET /api/admin/recon/exceptions: what still waits (the default) or what was resolved, newest first. */
export const listReconExceptionsQuerySchema = z.object({
  status: z.enum(['open', 'resolved'], 'status must be open or resolved.').optional(),
});
export type ListReconExceptionsQuery = z.infer<typeof listReconExceptionsQuerySchema>;

/** POST /api/admin/recon/exceptions/:id/resolve: what was done about it, as recon_exceptions.resolution_note's CHECK. */
export const resolveReconExceptionSchema = z.object({
  note: typedText(noteMax, `note must be at most ${noteMax} characters.`).refine(
    (value) => visibleLength(value) > 0,
    'Please say what was done about it.',
  ),
});
export type ResolveReconExceptionInput = z.infer<typeof resolveReconExceptionSchema>;

const REFUND_STATES = Constants.public.Enums.refund_state;

/** GET /api/admin/refunds: one state, or every refund not yet PROCESSED when none is given. */
export const listRefundsQuerySchema = z.object({
  state: z.enum(REFUND_STATES, `state must be one of: ${REFUND_STATES.join(', ')}.`).optional(),
});
export type ListRefundsQuery = z.infer<typeof listRefundsQuerySchema>;
