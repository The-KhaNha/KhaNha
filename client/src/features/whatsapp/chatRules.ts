import type { Translate } from '../../lib/i18n';
import type { WhatsAppChat } from '../../types/api';

/** How often the 24-hour window is looked at again: a minute late is fine, the server refuses a late reply anyway. */
export const WINDOW_TICK_MS = 60 * 1000;

export const chatName = (chat: WhatsAppChat, t: Translate) =>
  chat.customerName ?? t('WhatsApp customer');

export const windowClosed = (chat: WhatsAppChat, now: number) =>
  Date.parse(chat.windowClosesAt) <= now;

export type ChatState = 'YOU' | 'BOT' | 'CLOSED';

export const chatState = (chat: WhatsAppChat, now: number): ChatState =>
  chat.mode === 'BOT' ? 'BOT' : windowClosed(chat, now) ? 'CLOSED' : 'YOU';

/** A message kind the history shows as a label (its body is the WhatsApp type), in the staff's language. */
export function otherLabel(type: string, t: Translate): string {
  switch (type) {
    case 'image':
      return t('Photo');
    case 'sticker':
      return t('Sticker');
    case 'audio':
      return t('Voice message');
    case 'video':
      return t('Video');
    case 'document':
      return t('Document');
    case 'location':
      return t('Location');
    case 'contacts':
      return t('Contact card');
    default:
      return t('Message');
  }
}

/** A photo's or sticker's caption: its body, unless that is only its kind (kept when there was none). */
export const captionOf = (message: { kind: string; body: string }): string | null =>
  message.body === message.kind ? null : message.body;

/** The list's line under a name: the newest message, the bot's marked as such. */
export function chatPreview(chat: WhatsAppChat, t: Translate): string {
  const last = chat.lastMessage;
  if (!last) return '';
  const caption = captionOf(last);
  const body =
    last.kind === 'other'
      ? otherLabel(last.body, t)
      : last.kind === 'image' || last.kind === 'sticker'
        ? caption
          ? `${otherLabel(last.kind, t)}: ${caption}`
          : otherLabel(last.kind, t)
        : last.body;
  return last.fromBot ? t('Bot: {message}', { message: body }) : body;
}

const EMOJI = String.raw`(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)`;
const ONLY_EMOJI = new RegExp(String.raw`^\s*(?:${EMOJI}\s*){1,3}$`, 'u');

/** One to three emoji and nothing else: shown large. */
export const isEmojiOnly = (body: string) => ONLY_EMOJI.test(body);
