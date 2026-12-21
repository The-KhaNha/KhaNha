import type { RequestHandler, Response } from 'express';
import { currentStore, currentUser } from '../middleware/auth';
import type { ChatReplyInput } from '../schemas/whatsapp.schema';
import * as chatService from '../services/whatsappChat.service';
import type { BodyHandler } from '../types/http';

// A customer's own words: never cached by the browser, never logged (only ids and counts are).
const answer = (res: Response, body: object) => res.set('Cache-Control', 'no-store').json(body);
type ChatParams = { storeId: string; chatId: string };

/** GET /api/stores/:storeId/chats, after requireStore('chat.reply'). */
export const listChats: RequestHandler = async (req, res) =>
  answer(res, await chatService.listChats(currentStore(req).id));

/** GET /api/stores/:storeId/chats/:chatId/messages. */
export const chatThread: RequestHandler<ChatParams> = async (req, res) =>
  answer(res, await chatService.chatThread(currentStore(req).id, req.params.chatId));

/** POST /api/stores/:storeId/chats/:chatId/messages: sent from the café's number. */
export const replyToChat: BodyHandler<ChatReplyInput, ChatParams> = async (req, res) => {
  const storeId = currentStore(req).id;
  const by = currentUser(req).id;
  const message = await chatService.replyToChat(
    storeId,
    req.params.chatId,
    req.body.body,
    by,
    req.body.clientKey,
  );
  req.log.info({ storeId, chatId: req.params.chatId, by }, 'WhatsApp chat answered');
  answer(res.status(201), { message });
};

/** POST /api/stores/:storeId/chats/:chatId/release: back to the bot. */
export const releaseChat: RequestHandler<ChatParams> = async (req, res) => {
  await chatService.releaseChat(currentStore(req).id, req.params.chatId);
  res.sendStatus(204);
};
