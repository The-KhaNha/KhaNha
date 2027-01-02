import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { mediaStore } from '../integrations/media';
import type { UploadTarget } from '../integrations/media/port';
import { MEDIA_UPLOAD, MEDIA_VARIANTS, type MediaContentType } from '../schemas/limits';
import type { CreateUploadInput } from '../schemas/media.schema';
import type { RequestContext } from '../types/auth';
import type { Tables } from '../types/database';
import { notFound, uploadInvalid } from '../utils/errors';
import { isUuid } from '../utils/ids';
import { raisedByDatabase, supabaseAdmin } from '../utils/supabase';

export type MediaUploadRow = Tables<'media_uploads'>;

// The first bytes of each accepted format: the declared type and the file's extension prove nothing on their own.
const SIGNATURES: Record<MediaContentType, (bytes: Buffer) => boolean> = {
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) =>
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) =>
    b.subarray(0, 4).toString('latin1') === 'RIFF' &&
    b.subarray(8, 12).toString('latin1') === 'WEBP',
};

/** Whether `bytes` start the way a file of `contentType` does. */
export const looksLike = (contentType: string, bytes: Buffer): boolean =>
  contentType in SIGNATURES && SIGNATURES[contentType as MediaContentType](bytes);

/**
 * Whose upload it is: a store's public one, a customer's private one for their complaint, or a staff member's private
 * photo for a chat at their store (P16 PR 07).
 */
export type UploadOwner =
  | { storeId: string }
  | { customerId: string; complaintId: string }
  | { staffId: string; chatStoreId: string };

/** The rows an owner may reach: its visibility, and for a private one who started it and under which folder. */
function ownedBy<
  Q extends {
    eq(column: string, value: string): Q;
    like(column: string, pattern: string): Q;
  },
>(query: Q, owner: UploadOwner): Q {
  if ('storeId' in owner) return query.eq('visibility', 'PUBLIC').eq('store_id', owner.storeId);
  const [createdBy, folder] =
    'chatStoreId' in owner
      ? [owner.staffId, owner.chatStoreId]
      : [owner.customerId, owner.complaintId];
  return query
    .eq('visibility', 'PRIVATE')
    .eq('created_by', createdBy)
    .like('original_key', `private/${folder}/%`);
}

/** One of this owner's uploads; anyone else's, an unknown or a malformed id is 404. */
export async function getUpload(owner: UploadOwner, uploadId: string): Promise<MediaUploadRow> {
  if (!isUuid(uploadId)) throw notFound('Upload not found.');
  const { data } = await ownedBy(
    supabaseAdmin.from('media_uploads').select('*').eq('id', uploadId.toLowerCase()),
    owner,
  )
    .maybeSingle()
    .throwOnError();
  if (!data) throw notFound('Upload not found.');
  return data;
}

/**
 * How many uploads this owner started since `since`, whatever became of them (a complaint's bound, security scan F9).
 * A FAILED one counts too: it failed in the worker's decode, which is the cost the bound is for, and the sender decides
 * whether their bytes decode (security scan 27 December 2026, F7).
 */
export async function uploadsStartedSince(owner: UploadOwner, since: Date): Promise<number> {
  const { count } = await ownedBy(
    supabaseAdmin
      .from('media_uploads')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', since.toISOString()),
    owner,
  ).throwOnError();
  return count ?? 0;
}

/**
 * Starts an upload: a PENDING row whose storage key the API makes (`stores/<store>/uploads/<id>.<ext>`, or
 * `private/<complaint>/...` with `complaintId`), and where the client sends the bytes. The media store is asked first,
 * so an unreachable one leaves no row behind.
 */
export async function createUpload(
  storeId: string,
  input: CreateUploadInput,
  ctx: RequestContext,
  /** A private photo: the folder under `private/` (a complaint's id, or the store's for a chat) and its local route. */
  privateTo?: { folder: string; filePath: (uploadId: string) => string },
): Promise<{ uploadId: string; upload: UploadTarget }> {
  const id = randomUUID();
  const folder = privateTo ? `private/${privateTo.folder}` : `stores/${storeId}`;
  const key = `${folder}/uploads/${id}.${MEDIA_UPLOAD.types[input.contentType]}`;
  const upload = await mediaStore().createUpload(
    key,
    input.contentType,
    input.byteSize,
    privateTo ? privateTo.filePath(id) : `/api/stores/${storeId}/media/uploads/${id}/file`,
  );
  await supabaseAdmin
    .from('media_uploads')
    .insert({
      id,
      store_id: storeId,
      created_by: ctx.actor.id,
      visibility: privateTo ? 'PRIVATE' : 'PUBLIC',
      original_key: key,
      content_type: input.contentType,
      byte_size: input.byteSize,
    })
    .throwOnError();
  return { uploadId: id, upload };
}

/**
 * Local mode's upload route (S3 takes the bytes itself): exactly the declared size, of the declared type, starting
 * the way that type does, into a PENDING upload. Anything else is refused and nothing is written.
 */
export async function putLocalFile(
  owner: UploadOwner,
  uploadId: string,
  bytes: Buffer,
  contentType: string | undefined,
): Promise<void> {
  const store = mediaStore();
  if (store.kind !== 'local') throw notFound('Not found.');
  const row = await getUpload(owner, uploadId);
  if (row.status !== 'PENDING') throw uploadInvalid('This upload is already finished.', 'state');
  if (contentType?.split(';')[0]?.trim().toLowerCase() !== row.content_type)
    throw uploadInvalid(`Send the photo as ${row.content_type}, as declared.`, 'type');
  if (bytes.length !== row.byte_size)
    throw uploadInvalid(
      'The photo is not the size declared when the upload started.',
      'sizeMismatch',
    );
  if (!looksLike(row.content_type, bytes))
    throw uploadInvalid('That file is not a JPEG, PNG or WebP photo.', 'content');
  // Write-once: a photo already sent for this upload (or one racing this request) is never replaced.
  await store.write(row.original_key, bytes, row.content_type).catch((err: unknown) => {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST')
      throw uploadInvalid('The photo for this upload was already sent.', 'state');
    throw err;
  });
}

/**
 * Marks the upload UPLOADED (complete_media_upload, which emits media.uploaded) once its bytes are in storage at the
 * declared size and they start the way the declared type does. A second call changes nothing and emits nothing. Answers the upload as it now stands.
 */
export async function completeUpload(
  owner: UploadOwner,
  uploadId: string,
  ctx: RequestContext,
): Promise<MediaUploadRow> {
  const row = await getUpload(owner, uploadId);
  if (row.status === 'PENDING') {
    const store = mediaStore();
    const size = await store.size(row.original_key);
    if (size === null)
      throw uploadInvalid(
        'The photo has not arrived yet: send it, then finish the upload.',
        'notUploaded',
      );
    if (size !== row.byte_size) {
      await store.remove(row.original_key);
      throw uploadInvalid(
        'The photo is not the size declared when the upload started.',
        'sizeMismatch',
      );
    }
    // A bucket upload never passed through the API: the presigned form pins the type header and the size, not the
    // bytes, so the photo is checked here, as the local PUT checks it before writing.
    const bytes = await store.read(row.original_key);
    if (!bytes || !looksLike(row.content_type, bytes)) {
      await store.remove(row.original_key);
      throw uploadInvalid('That file is not a JPEG, PNG or WebP photo.', 'content');
    }
  }
  try {
    await supabaseAdmin
      .rpc('complete_media_upload', {
        p_store_id: row.store_id,
        p_upload_id: row.id,
        p_actor: ctx.actor,
        p_request_id: ctx.requestId,
      })
      .throwOnError();
  } catch (err) {
    if (raisedByDatabase(err, 'NOT_FOUND')) throw notFound('Upload not found.');
    throw err;
  }
  // Read again either way: a request racing this one may have completed the upload after the read above.
  return getUpload(owner, row.id);
}

/**
 * A private original the API writes itself (a customer's WhatsApp photo, P16 PR 06), reserved as a PENDING upload of no
 * one before its bytes are written: bytes a crash leaves behind then belong to an upload the nightly sweep removes.
 */
export async function reservePrivateOriginal(upload: {
  id: string;
  storeId: string;
  key: string;
  contentType: MediaContentType;
  byteSize: number;
}): Promise<void> {
  await supabaseAdmin
    .from('media_uploads')
    .insert({
      id: upload.id,
      store_id: upload.storeId,
      original_key: upload.key,
      content_type: upload.contentType,
      byte_size: upload.byteSize,
      status: 'PENDING',
      visibility: 'PRIVATE',
      created_by: null,
    })
    .throwOnError();
}

/** One variant the pipeline wrote: its key and its real size. */
export type MediaVariant = { width: number; height: number; key: string };

/**
 * A processed private photo as a JPEG, for a provider that takes no WebP (WhatsApp's photo messages, P16 PR 07): its
 * re-encoded variant (no metadata), converted. Null while it is not processed, or its bytes are gone.
 */
export async function processedJpeg(row: MediaUploadRow): Promise<Buffer | null> {
  const [variant] =
    ((row.status === 'PROCESSED' ? row.variants : null) as MediaVariant[] | null) ?? [];
  const bytes = variant ? await mediaStore().read(variant.key) : null;
  return bytes && (await sharp(bytes).jpeg({ quality: MEDIA_VARIANTS.webpQuality }).toBuffer());
}

/** The worker's read of an upload, by id alone (the event names it); null once it is gone. */
export async function getUploadForJob(uploadId: string): Promise<MediaUploadRow | null> {
  const { data } = await supabaseAdmin
    .from('media_uploads')
    .select('*')
    .eq('id', uploadId)
    .maybeSingle()
    .throwOnError();
  return data;
}

/**
 * Ends an UPLOADED upload: PROCESSED with its variants, or FAILED with a reason (finish_media_upload, which emits
 * media.processed / media.failed). Recorded as the worker, under the request that completed the upload. A repeat
 * changes nothing; returns whether this call moved it.
 */
export async function finishUpload(
  uploadId: string,
  outcome: { variants: MediaVariant[] } | { failure: string },
  requestId: string | null,
): Promise<boolean> {
  const processed = 'variants' in outcome;
  const { data } = await supabaseAdmin
    .rpc('finish_media_upload', {
      p_upload_id: uploadId,
      p_status: processed ? 'PROCESSED' : 'FAILED',
      p_variants: processed ? outcome.variants : undefined,
      p_failure: processed ? undefined : outcome.failure,
      p_actor: { type: 'WORKER' },
      p_request_id: requestId ?? undefined,
    })
    .throwOnError();
  return data;
}

/**
 * A processed upload of this store, for an item to show: its variants, narrowest first. Anything else (another store's,
 * unknown, not processed yet, failed, or swept after 24 hours unattached) is UPLOAD_INVALID `state`: upload again.
 */
export async function processedVariants(
  storeId: string,
  uploadId: string,
): Promise<MediaVariant[]> {
  const { data } = await supabaseAdmin
    .from('media_uploads')
    .select('status, variants')
    .eq('id', uploadId)
    .eq('store_id', storeId)
    .eq('visibility', 'PUBLIC')
    .maybeSingle()
    .throwOnError();
  if (data?.status !== 'PROCESSED' || !Array.isArray(data.variants) || data.variants.length === 0)
    throw uploadInvalid('That photo is not ready to use: upload it again.', 'state');
  return data.variants as MediaVariant[];
}

/**
 * The photo columns for `imageUploadId`: a processed upload of this store shows its largest variant (and offers all of
 * them as a srcset); null removes the photo; undefined changes nothing.
 */
export async function photoRow(
  storeId: string,
  imageUploadId: string | null | undefined,
): Promise<{ image_url?: string | null; image_variants?: MediaVariant[] | null }> {
  if (imageUploadId === undefined) return {};
  if (imageUploadId === null) return { image_url: null, image_variants: null };
  const variants = await processedVariants(storeId, imageUploadId);
  // processedVariants never answers an empty list; the last is the widest.
  const largest = variants[variants.length - 1] as MediaVariant;
  return { image_url: mediaStore().publicPath(largest.key), image_variants: variants };
}

/** Uploads the sweep reads at a time. */
export const SWEEP_BATCH = 50;

/** What the nightly sweep may delete (media_sweep_candidates): uploads, oldest first, and the variant keys with each. */
export async function sweepCandidates(
  now: Date,
): Promise<{ upload_id: string; original_key: string; remove_keys: string[] }[]> {
  const { data } = await supabaseAdmin
    .rpc('media_sweep_candidates', { p_now: now.toISOString(), p_limit: SWEEP_BATCH })
    .throwOnError();
  return data;
}

/** Whether a menu item, an order line, a store or a complaint shows the upload (media_upload_shown). */
export async function uploadShown(uploadId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .rpc('media_upload_shown', { p_upload_id: uploadId })
    .throwOnError();
  return data;
}

/** Whether an upload other than `uploadId` lists `key` among its variants (two uploads of one photo share keys). */
export async function variantHeldElsewhere(uploadId: string, key: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('media_uploads')
    .select('id')
    .neq('id', uploadId)
    .contains('variants', JSON.stringify([{ key }]))
    .limit(1)
    .throwOnError();
  return data.length > 0;
}

/** Deletes a swept upload's row, once its objects are gone. */
export async function deleteUpload(uploadId: string): Promise<void> {
  await supabaseAdmin.from('media_uploads').delete().eq('id', uploadId).throwOnError();
}
