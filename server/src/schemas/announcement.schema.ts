import { z } from 'zod';
import { POSTED_KINDS } from '../domain/banner';
import { typedText, visibleLength } from './common';
import { LIMITS } from './limits';

const { titleMax, bodyMax } = LIMITS.announcement;
/** announcements.position is a smallint. */
const POSITION_MAX = 32767;

const instant = (name: string) =>
  z.iso.datetime({ offset: true, message: `${name} must be an ISO 8601 date and time.` });

const fields = {
  kind: z.enum(POSTED_KINDS, `kind must be one of: ${POSTED_KINDS.join(', ')}.`),
  title: typedText(titleMax, `Title must be at most ${titleMax} characters.`).refine(
    (value) => visibleLength(value) >= 1,
    'Title is required.',
  ),
  // "" clears it, like null.
  body: typedText(bodyMax, `Text must be at most ${bodyMax} characters.`)
    .transform((value) => (value === '' ? null : value))
    .nullable(),
  // A processed upload of the same store (POST …/media/uploads); null removes the photo.
  imageUploadId: z.uuid('imageUploadId must be an upload id.').nullable(),
  // One of the store's own items, opened by the slide's "Order now"; there is no URL field.
  menuItemId: z.uuid('menuItemId must be an item id.').nullable(),
  position: z
    .number('position must be a number.')
    .int('position must be a whole number.')
    .min(0, 'position cannot be negative.')
    .max(POSITION_MAX, `position must be at most ${POSITION_MAX}.`),
  startsAt: instant('startsAt'),
  // null: until it is taken down.
  endsAt: instant('endsAt').nullable(),
};

const endsAfterStart = <T extends { startsAt?: string; endsAt?: string | null }>(input: T) =>
  !input.startsAt || !input.endsAt || Date.parse(input.endsAt) > Date.parse(input.startsAt);
const ENDS_AFTER_START = { message: 'The end must be after the start.', path: ['endsAt'] };

const optional = {
  body: fields.body.optional(),
  imageUploadId: fields.imageUploadId.optional(),
  menuItemId: fields.menuItemId.optional(),
  position: fields.position.optional(),
  startsAt: fields.startsAt.optional(),
  endsAt: fields.endsAt.optional(),
};

// A create without startsAt starts now (the column's default), so an end in the past is refused here, not by the table.
const createEndsAfterStart = <T extends { startsAt?: string; endsAt?: string | null }>(input: T) =>
  !input.endsAt ||
  Date.parse(input.endsAt) > (input.startsAt ? Date.parse(input.startsAt) : Date.now());

/** POST /api/stores/:storeId/announcements. Absent: no text, photo or item, last in order, from now, no end. */
export const createAnnouncementSchema = z
  .strictObject({ kind: fields.kind, title: fields.title, ...optional })
  .refine(createEndsAfterStart, ENDS_AFTER_START);

/** PATCH …/announcements/:id: only what is sent changes. */
export const updateAnnouncementSchema = z
  .strictObject({ kind: fields.kind.optional(), title: fields.title.optional(), ...optional })
  .refine(endsAfterStart, ENDS_AFTER_START)
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: 'Send at least one field to change.',
  });

// A platform notice (store_id null) has no store: no menu to open and no store's uploads to show.
const { imageUploadId: _photo, menuItemId: _item, ...platform } = optional;

/** POST /api/admin/announcements. */
export const createPlatformAnnouncementSchema = z
  .strictObject({ kind: fields.kind, title: fields.title, ...platform })
  .refine(createEndsAfterStart, ENDS_AFTER_START);

/** PATCH /api/admin/announcements/:id. */
export const updatePlatformAnnouncementSchema = z
  .strictObject({ kind: fields.kind.optional(), title: fields.title.optional(), ...platform })
  .refine(endsAfterStart, ENDS_AFTER_START)
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: 'Send at least one field to change.',
  });

export type CreateAnnouncementInput = z.infer<typeof createAnnouncementSchema>;
export type UpdateAnnouncementInput = z.infer<typeof updateAnnouncementSchema>;
