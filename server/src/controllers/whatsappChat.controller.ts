import type { RequestHandler, Response } from 'express';
import { currentStore, currentUser, requestContext } from '../middleware/auth';
import type {
  ChatListQuery,
  ChatReleaseInput,
  ChatReplyInput,
  ChatThreadQuery,
} from '../schemas/whatsapp.schema';
import * as chatService from '../services/whatsappChat.service';
import {
  chatMedia,
  chatPhotoUpload,
  completeChatPhoto,
  putChatPhotoFile,
  startChatPhoto,
} from '../services/whatsappMedia.service';
import type { CreateUploadInput } from '../schemas/media.schema';
import { toMediaUploadDto } from '../utils/serializers';
import type { BodyHandler, QueryHandler } from '../types/http';

// A customer's own words: never cached by the browser, never logged (only ids and counts are).
const answer = (res: Response, body: object) => res.set('Cache-Control', 'no-store').json(body);
type ChatParams = { storeId: string; chatId: string };

/** GET /api/stores/:storeId/chats, after requireStore('chat.reply'). */
export const listChats: QueryHandler<ChatListQuery> = async (req, res) =>
  answer(res, await chatService.listChats(currentStore(req).id, req.query.before));

/** GET /api/stores/:storeId/chats/:chatId/messages. */
export const chatThread: RequestHandler<ChatParams, unknown, unknown, ChatThreadQuery> = async (
  req,
  res,
) =>
  answer(
    res,
    await chatService.chatThread(currentStore(req).id, req.params.chatId, req.query.before),
  );

/** GET /api/stores/:storeId/chats/:chatId/media/:messageId: a customer's photo, the bytes, never a URL (P16 PR 06). */
export const getChatMedia: RequestHandler<ChatParams & { messageId: string }> = async (
  req,
  res,
) => {
  const bytes = await chatMedia(currentStore(req).id, req.params.chatId, req.params.messageId);
  res.set('Cache-Control', 'private, no-store').type('image/webp').send(bytes);
};

// A member's photo for a chat (P16 PR 07): the store photo's upload steps, private. Its DTO carries no URL: a private
// photo has none (the thread reads it through the media route once sent).
type PhotoParams = ChatParams & { uploadId: string };
const photoDto = (row: Parameters<typeof toMediaUploadDto>[0]) => toMediaUploadDto(row, () => '');

/** POST /api/stores/:storeId/chats/:chatId/photo-uploads: an upload id and where to send the bytes. */
export const createChatPhoto: BodyHandler<CreateUploadInput, ChatParams> = async (req, res) => {
  res
    .status(201)
    .set('Cache-Control', 'no-store')
    .json(
      await startChatPhoto(currentStore(req).id, req.params.chatId, req.body, requestContext(req)),
    );
};

/** PUT /api/stores/:storeId/chats/:chatId/photo-uploads/:uploadId/file (local mode): the raw bytes. */
export const putChatPhoto: RequestHandler<PhotoParams> = async (req, res) => {
  const body: unknown = req.body;
  await putChatPhotoFile(
    currentStore(req).id,
    currentUser(req).id,
    req.params.uploadId,
    Buffer.isBuffer(body) ? body : Buffer.alloc(0),
    req.headers['content-type'],
  );
  res.status(204).end();
};

/** POST /api/stores/:storeId/chats/:chatId/photo-uploads/:uploadId/complete. */
export const completeChatPhotoUpload: RequestHandler<PhotoParams> = async (req, res) => {
  const row = await completeChatPhoto(
    currentStore(req).id,
    req.params.chatId,
    req.params.uploadId,
    requestContext(req),
  );
  answer(res, { upload: photoDto(row) });
};

/** GET /api/stores/:storeId/chats/:chatId/photo-uploads/:uploadId: the member's own upload, while the worker runs. */
export const getChatPhotoUpload: RequestHandler<PhotoParams> = async (req, res) => {
  const row = await chatPhotoUpload(currentStore(req).id, currentUser(req).id, req.params.uploadId);
  answer(res, { upload: photoDto(row) });
};

/** POST /api/stores/:storeId/chats/:chatId/messages: sent from the café's number. */
export const replyToChat: BodyHandler<ChatReplyInput, ChatParams> = async (req, res) => {
  const storeId = currentStore(req).id;
  const by = currentUser(req).id;
  const message = await chatService.replyToChat(storeId, req.params.chatId, req.body.body, by, {
    clientKey: req.body.clientKey,
    handedOverAt: req.body.handedOverAt,
    photoUploadId: req.body.photoUploadId,
  });
  req.log.info(
    { storeId, chatId: req.params.chatId, by, photo: Boolean(req.body.photoUploadId) },
    'WhatsApp chat answered',
  );
  answer(res.status(201), { message });
};

/** POST /api/stores/:storeId/chats/:chatId/release: back to the bot. */
export const releaseChat: BodyHandler<ChatReleaseInput, ChatParams> = async (req, res) => {
  await chatService.releaseChat(currentStore(req).id, req.params.chatId, req.body.handedOverAt);
  res.sendStatus(204);
};
