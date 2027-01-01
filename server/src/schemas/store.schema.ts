import { z } from 'zod';
import { waNumber } from './whatsapp.schema';
import { phoneField, trimBlank, typedText, visibleLength } from './common';
import { LIMITS } from './limits';
import { STORE_TAG_IDS, STORE_TAGS_MAX } from '../domain/discovery';

/** The `stores.slug` CHECK constraint, so a ref that cannot be a slug is 404 without a database round-trip. */
export const STORE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

// Only a string: every ref that names no store (too long, wrong shape, unknown) is the same 404, never a 400.
export const storeRefParamsSchema = z.object({ storeRef: z.string() });

export const storeListQuerySchema = z.object({
  // An empty `?area=` (a picker with nothing chosen) means every area.
  area: z
    .string()
    .max(60, 'Area is too long.')
    .optional()
    .transform((area) => area || undefined),
});
export type StoreListQuery = z.infer<typeof storeListQuerySchema>;

const { nameMin, nameMax, slugMin, slugMax, taglineMax, descriptionMax, areaMax, addressMax } =
  LIMITS.store;

/** A new branch's slug: the stores.slug shape, and LIMITS.store's length. */
export const NEW_STORE_SLUG_PATTERN = new RegExp(
  `^(?=.{${slugMin},${slugMax}}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$`,
);

const name = typedText(nameMax, `Name must be at most ${nameMax} characters.`).refine(
  // Code points too, as stores_name_length counts them.
  (value) => visibleLength(value) >= nameMin && Array.from(value).length >= nameMin,
  `Name must be at least ${nameMin} characters.`,
);
// Optional place fields: a blank one clears it (null), as the column allows.
const place = (max: number, label: string) =>
  z.preprocess(
    (value) => (typeof value === 'string' && visibleLength(value) === 0 ? null : value),
    typedText(max, `${label} must be at most ${max} characters.`).nullable(),
  );

export const createStoreSchema = z.strictObject({
  name,
  // Lower-case letters, digits and dashes; omitted: made from the name.
  slug: z
    .string()
    .regex(
      NEW_STORE_SLUG_PATTERN,
      `Use ${slugMin}–${slugMax} lower-case letters, digits and dashes, not starting or ending with a dash.`,
    )
    .optional(),
  area: place(areaMax, 'Area').optional(),
  addressLine: place(addressMax, 'Address').optional(),
});

export const updateStoreProfileSchema = z
  .strictObject({
    name: name.optional(),
    tagline: typedText(taglineMax, `Tagline must be at most ${taglineMax} characters.`).optional(),
    description: typedText(
      descriptionMax,
      `Description must be at most ${descriptionMax} characters.`,
    ).optional(),
    area: place(areaMax, 'Area').optional(),
    addressLine: place(addressMax, 'Address').optional(),
    // null or a blank one clears it.
    contactPhone: phoneField
      .nullable()
      .transform((value) => value ?? null)
      .optional(),
    // The café's own WhatsApp number (P7-B.3b), digits with the country code; null clears it.
    supportWhatsappNumber: waNumber.nullable().optional(),
    // A processed upload of this store (POST …/media/uploads); null removes the photo, absent keeps it.
    imageUploadId: z.uuid('imageUploadId must be an upload id.').nullable().optional(),
    // Cuisine tags from the fixed list (P12.1); [] clears them.
    tags: z
      .array(z.enum(STORE_TAG_IDS, 'Choose tags from the list.'))
      .max(STORE_TAGS_MAX, `Choose at most ${STORE_TAGS_MAX} tags.`)
      .refine((tags) => new Set(tags).size === tags.length, 'Choose each tag once.')
      .optional(),
    // Where the café is (P12.2), for "Near you"; null clears it. Stored to five decimals.
    location: z
      .strictObject({
        lat: z
          .number('Latitude must be a number.')
          .min(-90, 'Latitude is -90 to 90.')
          .max(90, 'Latitude is -90 to 90.'),
        lng: z
          .number('Longitude must be a number.')
          .min(-180, 'Longitude is -180 to 180.')
          .max(180, 'Longitude is -180 to 180.'),
      })
      .nullable()
      .optional(),
  })
  .refine((input) => Object.values(input).some((value) => value !== undefined), {
    message: 'Send at least one field to change.',
  });

/** The branch's or chain's name typed to confirm a delete: any case, any blank around it (as the server checks it). */
export const confirmNameField = typedText(
  nameMax,
  `Name must be at most ${nameMax} characters.`,
).refine((value) => visibleLength(value) > 0, 'Type the name to confirm.');

/** Whether the typed confirmation names `name`: trimmed and case-insensitive, so a phone's capitals do not refuse it. */
export const namesMatch = (typed: string, name: string): boolean =>
  trimBlank(typed).toLowerCase() === trimBlank(name).toLowerCase();

/**
 * POST /api/stores/:storeId/archive and /api/brands/:brandId/archive: the name typed to confirm, and the emailed code
 * once the server asked for one (an account with an authenticator sends none: a recent authenticator code on its token is the second step).
 */
export const archiveSchema = z.strictObject({
  confirmName: confirmNameField,
  code: z
    .string('Enter the code from the email.')
    .regex(/^\d{6}$/, 'The code is 6 digits.')
    .optional(),
});

export type CreateStoreInput = z.infer<typeof createStoreSchema>;
export type ArchiveInput = z.infer<typeof archiveSchema>;
export type UpdateStoreProfileInput = z.infer<typeof updateStoreProfileSchema>;
