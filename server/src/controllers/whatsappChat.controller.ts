import type { RequestHandler, Response } from 'express';
import { currentStore, currentUser } from '../middleware/auth';
import type {
  ChatListQuery,
  ChatReleaseInput,
  ChatReplyInput,
  ChatThreadQuery,
} from '../schemas/whatsapp.schema';
import * as chatService from '../services/whatsappChat.service';
import { chatMedia } from '../services/whatsappMedia.service';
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

/** POST /api/stores/:storeId/chats/:chatId/messages: sent from the café's number. */
export const replyToChat: BodyHandler<ChatReplyInput, ChatParams> = async (req, res) => {
  const storeId = currentStore(req).id;
  const by = currentUser(req).id;
  const message = await chatService.replyToChat(storeId, req.params.chatId, req.body.body, by, {
    clientKey: req.body.clientKey,
    handedOverAt: req.body.handedOverAt,
  });
  req.log.info({ storeId, chatId: req.params.chatId, by }, 'WhatsApp chat answered');
  answer(res.status(201), { message });
};

/** POST /api/stores/:storeId/chats/:chatId/release: back to the bot. */
export const releaseChat: BodyHandler<ChatReleaseInput, ChatParams> = async (req, res) => {
  await chatService.releaseChat(currentStore(req).id, req.params.chatId, req.body.handedOverAt);
  res.sendStatus(204);
};
