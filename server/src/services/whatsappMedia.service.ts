import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import { mediaStore } from '../integrations/media';
import { whatsAppSender } from '../integrations/whatsapp';
import { MEDIA_UPLOAD, type MediaContentType } from '../schemas/limits';
import { IntegrationError, notFound } from '../utils/errors';
import { isUuid } from '../utils/ids';
import { supabaseAdmin } from '../utils/supabase';
import type { CreateUploadInput } from '../schemas/media.schema';
import type { RequestContext } from '../types/auth';
import * as media from './media.service';
import type { MediaVariant } from './media.service';
import { assertChatsReadable, openStoreChat, storeChatOf } from './whatsappChat.service';

// A customer's photo or sticker in a chat (P16 PR 06, D11; docs/JOBS.md "WhatsApp"). The job fetches it from Meta while
// its link lasts and stores it as a private media upload; the media worker re-encodes it (no metadata, so no location)
// and the chat page reads it through GET /stores/:storeId/chats/:chatId/media/:messageId. Never logged: the media id,
// its link, the bytes, or anything naming the customer.

const isMediaType = (mime: string): mime is MediaContentType => mime in MEDIA_UPLOAD.types;

/** A picture that can never be had: the message says so (FAILED) and the job ends. */
async function fail(messageId: string, reason: string, log: Logger) {
  await supabaseAdmin
    .from('whatsapp_messages')
    .update({ media_status: 'FAILED', media_id: null })
    .eq('id', messageId)
    .eq('media_status', 'PENDING')
    .throwOnError();
  log.warn({ messageId, reason }, 'WhatsApp photo not kept');
}

/**
 * `whatsapp.media`: downloads one message's picture and hands it to the media worker (store_whatsapp_media). Done
 * once: a message no longer PENDING is skipped. A retryable Meta failure is thrown for the runner to retry, and on the
 * last attempt marks the photo FAILED instead, so the thread never waits for a picture that will not come.
 */
export async function fetchChatMedia(
  messageId: string,
  opts: { requestId: string | null; lastAttempt: boolean; log: Logger },
) {
  try {
    await fetchOnce(messageId, opts);
  } catch (err) {
    // The last try's failure, whatever it was (the store, the database), still ends the wait.
    if (!opts.lastAttempt) throw err;
    opts.log.error({ err, messageId }, 'WhatsApp photo fetch gave up');
    await fail(messageId, 'gave up', opts.log);
  }
}

async function fetchOnce(
  messageId: string,
  { requestId, lastAttempt, log }: { requestId: string | null; lastAttempt: boolean; log: Logger },
) {
  const { data: message } = await supabaseAdmin
    .from('whatsapp_messages')
    .select('id, store_id, media_id, media_status')
    .eq('id', messageId)
    .maybeSingle()
    .throwOnError();
  if (message?.media_status !== 'PENDING') return;
  const sender = whatsAppSender();
  if (!sender || !message.media_id) return fail(messageId, 'no provider', log);

  let file: { bytes: Buffer; mime: string };
  try {
    file = await sender.downloadMedia(message.media_id, MEDIA_UPLOAD.maxBytes);
  } catch (err) {
    if (err instanceof IntegrationError && err.retryable && !lastAttempt) throw err;
    if (!(err instanceof IntegrationError)) throw err;
    return fail(messageId, 'download refused', log);
  }
  // The type only names the key; the media worker decides what the bytes are and refuses anything else.
  const mime = file.mime.split(';')[0]!.trim().toLowerCase();
  if (!isMediaType(mime)) return fail(messageId, 'not a JPEG, PNG or WebP', log);
  if (file.bytes.length === 0) return fail(messageId, 'empty', log);

  const uploadId = randomUUID();
  const key = `private/${message.store_id}/uploads/${uploadId}.${MEDIA_UPLOAD.types[mime]}`;
  const store = mediaStore();
  // The row first, PENDING and tied to no message: bytes a crash leaves behind still belong to an upload, which the
  // nightly sweep removes (the bucket's lifecycle rule covers only tagged originals).
  await media.reservePrivateOriginal({
    id: uploadId,
    storeId: message.store_id,
    key,
    contentType: mime,
    byteSize: file.bytes.length,
  });
  await store.write(key, file.bytes, mime);
  // A failure here may have committed: the original stays (the retry finds the message STORED, or the sweep takes it).
  const { data: stored } = await supabaseAdmin
    .rpc('store_whatsapp_media', {
      p_message_id: messageId,
      p_upload_id: uploadId,
      p_original_key: key,
      p_content_type: mime,
      p_byte_size: file.bytes.length,
      p_request_id: requestId ?? undefined,
    })
    .throwOnError();
  // Another run stored it first: this copy is nobody's.
  if (!stored) await store.remove(key);
  else log.info({ messageId, uploadId }, 'WhatsApp photo stored');
}

/**
 * A chat photo's bytes, for the members who may read the chat (the route checks `chat.reply` at the store), on the
 * thread's terms (409 CHAT_NOT_IN_INBOX while the inbox is off). Another store's message, another chat's, or a photo
 * not ready (fetching, failed, purged) is 404.
 */
export async function chatMedia(
  storeId: string,
  chatId: string,
  messageId: string,
): Promise<Buffer> {
  const none = () => notFound('Photo not found.');
  if (!isUuid(chatId) || !isUuid(messageId)) throw none();
  await assertChatsReadable(storeId);
  const { data } = await supabaseAdmin
    .from('whatsapp_messages')
    .select('upload:media_uploads (status, variants)')
    .eq('id', messageId)
    .eq('chat_id', chatId)
    .eq('store_id', storeId)
    .maybeSingle()
    .throwOnError();
  if (data?.upload?.status !== 'PROCESSED') throw none();
  const [variant] = data.upload.variants as MediaVariant[];
  const bytes = variant ? await mediaStore().read(variant.key) : null;
  if (!bytes) throw none();
  return bytes;
}

// A member's photo for a chat (P16 PR 07): a private upload under the store's folder, reachable only by the member who
// started it; the reply (replyToChat with photoUploadId) sends it once the media worker has re-encoded it.
const chatPhotoOwner = (storeId: string, userId: string): media.UploadOwner => ({
  staffId: userId,
  chatStoreId: storeId,
});

/** Starts the upload of a photo for a chat open to a reply now (the same refusals as a reply's). */
export async function startChatPhoto(
  storeId: string,
  chatId: string,
  input: CreateUploadInput,
  ctx: RequestContext,
) {
  const chat = await openStoreChat(storeId, chatId);
  return media.createUpload(storeId, input, ctx, {
    folder: storeId,
    filePath: (uploadId) =>
      `/api/stores/${storeId}/chats/${chat.id}/photo-uploads/${uploadId}/file`,
  });
}

/** Local mode's photo route, as for a store's photo. */
export const putChatPhotoFile = (
  storeId: string,
  userId: string,
  uploadId: string,
  bytes: Buffer,
  contentType: string | undefined,
) => media.putLocalFile(chatPhotoOwner(storeId, userId), uploadId, bytes, contentType);

/** Checks the photo that was sent and hands it to the media worker; the chat must still be this store's. */
export async function completeChatPhoto(
  storeId: string,
  chatId: string,
  uploadId: string,
  ctx: RequestContext,
) {
  await storeChatOf(storeId, chatId);
  return media.completeUpload(chatPhotoOwner(storeId, ctx.actor.id), uploadId, ctx);
}

/** The member's own chat photo upload, for the client's wait on the media worker. */
export const chatPhotoUpload = (storeId: string, userId: string, uploadId: string) =>
  media.getUpload(chatPhotoOwner(storeId, userId), uploadId);
