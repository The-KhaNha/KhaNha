import { z } from 'zod';
import { optionalField, typedText, visibleLength } from './common';
import { LIMITS } from './limits';

/** What a complaint is about, as the CHECK on public.complaints.kind. */
export const COMPLAINT_KINDS = [
  'WRONG_ITEM',
  'MISSING_ITEM',
  'QUALITY',
  'LATE',
  'REFUND',
  'OTHER',
] as const;

const { bodyMax, noteMax } = LIMITS.complaint;

/** POST /api/orders/:id/complaints. */
export const orderComplaintSchema = z.object({
  kind: z.enum(COMPLAINT_KINDS, `kind must be one of: ${COMPLAINT_KINDS.join(', ')}.`),
  body: typedText(bodyMax, `Please keep it under ${bodyMax} characters.`).refine(
    (value) => visibleLength(value) > 0,
    'Please tell us what went wrong.',
  ),
});
export type OrderComplaintInput = z.infer<typeof orderComplaintSchema>;

/** POST /api/me/complaints: to the grievance officer, about one of the caller's orders or about none. */
export const officerComplaintSchema = orderComplaintSchema.extend({
  orderId: z.uuid('orderId must be a UUID.').optional(),
});
export type OfficerComplaintInput = z.infer<typeof officerComplaintSchema>;

const note = optionalField(typedText(noteMax, `note must be at most ${noteMax} characters.`));
// The customer is told why, so a refusal needs its reason.
const declinedNeedsNote = {
  check: (input: { decision: string; note?: string | undefined }) =>
    input.decision !== 'DECLINED' || input.note !== undefined,
  error: { message: 'Please tell the customer why.', path: ['note'] },
};

/** POST /api/stores/:storeId/complaints/:complaintId/decide. REFUND_ASKED hands it to an admin. */
export const decideComplaintSchema = z
  .object({
    decision: z.enum(
      ['PUT_RIGHT', 'DECLINED', 'REFUND_ASKED'],
      'decision must be PUT_RIGHT, DECLINED or REFUND_ASKED.',
    ),
    note,
  })
  .refine(declinedNeedsNote.check, declinedNeedsNote.error);

/** POST /api/admin/complaints/:complaintId/resolve. */
export const resolveComplaintSchema = z
  .object({
    decision: z.enum(['PUT_RIGHT', 'DECLINED'], 'decision must be PUT_RIGHT or DECLINED.'),
    note,
  })
  .refine(declinedNeedsNote.check, declinedNeedsNote.error);

export type DecideComplaintInput = z.infer<typeof decideComplaintSchema>;
export type ResolveComplaintInput = z.infer<typeof resolveComplaintSchema>;

/** Both work lists: what still waits (the default), oldest first, or what was answered, newest first. */
export const listComplaintsQuerySchema = z.object({
  status: z.enum(['open', 'resolved'], 'status must be open or resolved.').optional(),
});
export type ListComplaintsQuery = z.infer<typeof listComplaintsQuerySchema>;
