import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import {
  botNeeds,
  botTurn,
  CART_HANDOFF_MINUTES,
  type BotChat,
  type BotFacts,
  type BotMenu,
  type BotOrder,
  type BotReply,
  type BotState,
  type BotTurn,
  type CartLine,
  cafePicker,
  type PickerCafe,
} from '../domain/whatsappBot';
import { answeringNumber } from '../domain/whatsappNumber';
import { whatsAppSender } from '../integrations/whatsapp';
import {
  INBOUND_TEXT_MAX,
  truncateCodePoints,
  type WhatsAppSender,
} from '../integrations/whatsapp/port';
import type {
  WhatsAppChatDto,
  WhatsAppChatMessageDto,
  WhatsAppChatPreviewDto,
  WhatsAppMediaStatus,
  WhatsAppMessageKind,
} from '../types/api';
import type { AuthUser, RequestContext } from '../types/auth';
import type { Json, Tables } from '../types/database';
import { env } from '../utils/env';
import {
  AppError,
  chatHandedOverAgain,
  chatNotInInbox,
  chatWindowClosed,
  IntegrationError,
  notFound,
  replyUnconfirmed,
  uploadInvalid,
  validationError,
  whatsappNotAvailable,
} from '../utils/errors';
import { LIMITS } from '../schemas/limits';
import { isUuid } from '../utils/ids';
import { memoryLimit } from '../utils/memoryLimit';
import type { StoreWithBrand } from '../utils/serializers';
import { supabaseAdmin } from '../utils/supabase';
import { hashHandoffToken, newHandoffToken } from './cartHandoff.service';
import { orderComplaintOpenedBy, reportOrder } from './complaint.service';
import { PHOTO_CAPTION_MAX } from '../schemas/whatsapp.schema';
import { isEnabled } from './flags.service';
import { getUpload, processedJpeg } from './media.service';
import { getStoreMenu } from './menu.service';
import { getOrder, listOrders, pickupTokens } from './order.service';
import { getOpenFields } from './schedule.service';
import { getSettings } from './settings.service';
import { getStoreById } from './store.service';

// The chat (P7-B.3b/3c, docs/JOBS.md "WhatsApp"): the worker's turn of the bot for one inbound message, and the staff
// inbox for "Message the café". A chat action runs as the linked profile through the services the website uses, its
// events marked `channel: whatsapp`; a number that merely matches a profile opens nothing. Texts, numbers, ids and
// names are a person's: never logged.

/** Meta's customer service window: the café may write freely this long after the customer last did. */
export const CHAT_WINDOW_HOURS = 24;
const CHAT_WINDOW_MS = CHAT_WINDOW_HOURS * 60 * 60 * 1000;
/** Most chats one page of the list returns, and most messages one page of a thread does (the newest). Platform constants. */
const CHATS_MAX = 100;
const MESSAGES_MAX = 200;

type ChatRow = Tables<'whatsapp_chats'>;
export interface InboundRow {
  id: string;
  store_id: string | null;
  wa_id: string;
  sender_phone: string | null;
  sender_name: string | null;
  phone_number_id: string;
  type: string;
  body: string | null;
  received_at: string;
  /** When the customer sent it (Meta's time); null for a message recorded before it was kept. */
  sent_at: string | null;
  /** A tapped choice's label (Meta's `title`); null for anything else, or a tap recorded before it was kept. */
  title: string | null;
  /** A photo's or sticker's Meta media id (PR 06); its caption is `body`. Null for anything else. */
  media_id: string | null;
  media_mime: string | null;
}

/** When the customer wrote: Meta's time, so a delivery Meta made late does not open the café's window. */
const wroteAt = (row: InboundRow) => row.sent_at ?? row.received_at;

const origin = () => env.CLIENT_ORIGIN[0];

/** The platform's shared KhaNha number, as the deployment names it (P16). */
export const platformNumber = () => ({
  id: env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID,
  number: env.WHATSAPP_PLATFORM_NUMBER,
});

/**
 * The cafés on the shared number now (P16 PR 02): ACTIVE, put there by an admin, with no LIVE number of their own (which
 * wins, D2), and their chat on. By name.
 */
export async function sharedCafes(): Promise<PickerCafe[]> {
  const { data } = await supabaseAdmin
    .from('stores')
    .select('id, name, area, whatsapp_status')
    .eq('whatsapp_shared', true)
    .eq('status', 'ACTIVE')
    .eq('is_template', false)
    .order('name')
    .throwOnError();
  const open = data.filter((s) => s.whatsapp_status !== 'LIVE');
  const on = await Promise.all(open.map((s) => isEnabled('whatsapp_chat', { storeId: s.id })));
  return open.filter((_, i) => on[i]).map(({ id, name, area }) => ({ id, name, area }));
}

/** The store when its chat is on: ACTIVE, answering on a number (its own LIVE one, or the shared one), `whatsapp_chat` on. */
async function chatStore(storeId: string): Promise<StoreWithBrand | null> {
  // A store that is not there has no chat; a failed read is the caller's error, never an inbox that is off.
  const store = await getStoreById(storeId).catch((err: unknown) => {
    if (err instanceof AppError && err.status === 404) return null;
    throw err;
  });
  if (!store || store.status !== 'ACTIVE' || !answeringNumber(store, platformNumber())) return null;
  return (await isEnabled('whatsapp_chat', { storeId })) ? store : null;
}

/** The linked profile as a customer: no memberships, so an order is found only when it is their own. */
async function linkedCustomer(keys: string[]): Promise<AuthUser | null> {
  const { data } = await supabaseAdmin
    .from('profiles')
    .select('id, role')
    .in('whatsapp_id', keys)
    .limit(1)
    .maybeSingle()
    .throwOnError();
  return data && { id: data.id, role: data.role, memberships: [], ownedBrandIds: [] };
}

function botMenu(menu: Awaited<ReturnType<typeof getStoreMenu>>, maxLines: number): BotMenu {
  return {
    categories: menu.categories.map((category) => ({
      name: category.name,
      items: category.items.map((item) => ({
        id: item.id,
        name: item.name,
        price: item.price,
        available: item.isAvailable,
        stock: item.stockQuantity,
        needsWebsite: item.modifierGroupIds.some(
          (id) => (menu.modifierGroups[id]?.minSelect ?? 0) > 0,
        ),
      })),
    })),
    maxQuantityPerItem: menu.rules.maxQuantityPerItem,
    maxLines,
  };
}

const toBotOrder = (order: {
  id: string;
  order_number: number | string;
  status: string;
}): BotOrder => ({
  id: order.id,
  number: String(order.order_number),
  status: order.status,
  url: `${origin()}/orders/${order.id}`,
});

/**
 * One inbound message the bot answers (after LINK and STOP, which handleInbound takes first). The turn commits in one
 * transaction (apply_chat_turn): the chat's new state, the messages it hands to the inbox and the message marked
 * handled, so a failure anywhere before the commit leaves the message for the job's retry, and a redelivered message
 * already applied answers nothing. A complaint is opened before the commit, once per order for this message; the
 * replies go after it, from the café's number (a failed reply is lost, never sent twice).
 */
export async function chatTurn(
  row: InboundRow,
  requestId: string | null,
  log: Logger,
  /** The café was just chosen on the shared number (P16 PR 02): the bot answers with its greeting. */
  { greet = false }: { greet?: boolean } = {},
): Promise<string> {
  const sender = whatsAppSender();
  const store = row.store_id ? await chatStore(row.store_id) : null;
  // The café's number changed since the message came in (read now, not from the cache): the customer wrote to a number
  // it no longer answers on.
  if (!sender || !store || (await currentNumber(store.id)) !== row.phone_number_id) {
    await markHandled(row.id);
    return 'seen';
  }
  const { data: saved } = await supabaseAdmin
    .from('whatsapp_chats')
    .upsert(
      {
        store_id: store.id,
        wa_id: row.wa_id,
        // The window runs from when the customer wrote, not from when the worker got to it.
        last_inbound_at: wroteAt(row),
        ...(row.sender_name && { customer_name: row.sender_name }),
      },
      { onConflict: 'store_id,wa_id' },
    )
    .select()
    .single()
    .throwOnError();
  let chatRow: ChatRow = saved;
  let facts = store;
  // A photo's caption is no command: only what was typed or tapped reaches the bot.
  const inbound = greet
    ? { text: 'hi', tapped: false }
    : {
        text: row.type === 'text' || row.type === 'interactive' ? row.body : null,
        tapped: row.type === 'interactive',
      };
  const keys = [row.wa_id, ...(row.sender_phone ? [row.sender_phone] : [])];
  const reported = new Map<string, string | null>();
  // The worker runs several jobs at once, and the inbox writes too: a turn commits only over the version it read
  // (compare-and-set), else it reads the chat again and answers from that, so no handover, release or cart line is lost.
  for (let attempt = 1; ; attempt++) {
    // Read on every attempt: a customer who unlinked meanwhile acts as no one (not as the profile they left).
    const customer = await linkedCustomer(keys);
    const { turn, handoffToken } = await answer(facts, chatRow, inbound, customer);
    const { replies, inbox } = await durableEffects(turn, customer, requestId, reported);
    // "Switch café" (D3, D5): the café is forgotten before the turn commits, as the commit marks the message handled and
    // a retry would skip it. Forgetting again on a STALE attempt changes nothing.
    const switching = turn.effects.some((e) => e.type === 'switch');
    if (switching)
      await supabaseAdmin
        .from('whatsapp_routes')
        .delete()
        .eq('phone_number_id', row.phone_number_id)
        .eq('wa_id', row.wa_id)
        .throwOnError();
    const { data: result } = await supabaseAdmin
      .rpc('apply_chat_turn', {
        p_event_id: row.id,
        p_chat_id: chatRow.id,
        p_version: chatRow.version,
        p_changes: changes(chatRow, turn) as Json,
        p_inbox: inbox,
        p_transcript: transcript(row, inbox, replies) as unknown as Json,
        ...(handoffToken &&
          turn.effects.some((e) => e.type === 'handoff') && {
            p_handoff: {
              tokenHash: hashHandoffToken(handoffToken),
              senderPhone: row.sender_phone,
              ttlSeconds: CART_HANDOFF_MINUTES * 60,
            },
          }),
      })
      .throwOnError();
    if (result === 'DONE') return 'repeat';
    if (result === 'APPLIED') {
      if (switching) replies.push(...cafePicker(await sharedCafes(), 0));
      await sendAll(sender, row.phone_number_id, row.wa_id, replies, log, row.id);
      return turn.chat.mode === 'STAFF' ? 'inbox' : 'bot';
    }
    if (attempt === TURN_ATTEMPTS) throw new Error('WhatsApp chat kept changing during a turn');
    // The café switched its inbox off since the store was read: answer as the bot does with it off.
    if (result === 'INBOX_OFF') facts = { ...facts, whatsapp_inbox_enabled: false };
    const { data: fresh } = await supabaseAdmin
      .from('whatsapp_chats')
      .select()
      .eq('id', chatRow.id)
      .single()
      .throwOnError();
    chatRow = fresh;
  }
}
/** The number the café answers on now (read, not cached): its own LIVE one, or the shared one. */
async function currentNumber(storeId: string) {
  const { data } = await supabaseAdmin
    .from('stores')
    .select('whatsapp_phone_number_id, whatsapp_number, whatsapp_status, whatsapp_shared')
    .eq('id', storeId)
    .single()
    .throwOnError();
  return answeringNumber(data, platformNumber())?.id ?? null;
}

/** Marks a message the bot will not answer (the chat is off for its store) as handled. */
export async function markHandled(eventRowId: string) {
  await supabaseAdmin
    .from('whatsapp_events')
    .update({ handled_at: new Date().toISOString() })
    .eq('id', eventRowId)
    .is('handled_at', null)
    .throwOnError();
}

/** A LINK or STOP is the customer writing too: the chat's window runs from it. Nothing else of the chat changes. */
export async function touchChat(row: InboundRow) {
  if (!row.store_id) return;
  await supabaseAdmin
    .from('whatsapp_chats')
    .update({ last_inbound_at: wroteAt(row) })
    .eq('store_id', row.store_id)
    .eq('wa_id', row.wa_id)
    .lt('last_inbound_at', wroteAt(row))
    .throwOnError();
}

/** Times a turn answers from a fresh read after another write won, before it gives up (the job fails, logged). */
const TURN_ATTEMPTS = 5;

/** The bot's answer to one message, from the chat as read and what the store and the profile look like now. */
async function answer(
  store: StoreWithBrand,
  chatRow: ChatRow,
  inbound: { text: string | null; tapped: boolean },
  customer: AuthUser | null,
) {
  const chat: BotChat = {
    mode: chatRow.mode as BotChat['mode'],
    state: chatRow.state as BotState,
    cart: chatRow.cart as unknown as CartLine[],
  };
  const needs = botNeeds(chat, inbound);

  const [open, ordering, settings] = await Promise.all([
    getOpenFields(store),
    isEnabled('whatsapp_ordering', { storeId: store.id, ...(customer && { userId: customer.id }) }),
    needs.menu ? getSettings() : null,
  ]);
  const facts: BotFacts = {
    store: {
      name: store.name,
      menuUrl: `${origin()}/s/${store.slug}/menu`,
      isOpen: open.isOpen,
      openLabel: open.openLabel,
      contactPhone: store.contact_phone,
      supportNumber: store.support_whatsapp_number,
      inbox: store.whatsapp_inbox_enabled,
      ordering,
      shared: answeringNumber(store, platformNumber())?.shared ?? false,
    },
    linked: customer !== null,
  };
  if (needs.orders && customer)
    facts.orders = (await listOrders(customer, undefined, store.id)).map(toBotOrder);
  if (needs.orderId !== null)
    facts.order = customer ? await ownOrder(customer, needs.orderId, store.id) : null;
  if (settings) facts.menu = botMenu(await getStoreMenu(store), settings.max_lines_per_order);
  // A fresh token on every attempt: a STALE attempt saved no handoff, so its link would open nothing.
  const handoffToken = needs.handoff && ordering ? newHandoffToken() : undefined;
  // After `#`: the browser never sends a fragment, so the live token is in no request line or access log.
  if (handoffToken) facts.handoffUrl = `${origin()}/cart#handoff=${handoffToken}`;
  return { turn: botTurn(chat, inbound, facts), handoffToken };
}

/**
 * Only what the turn changed, and always the version (the trigger sets it; sent so the update is never empty). A
 * handover is stamped now, not when the message came in: the café's 24 hours to answer (hand_back_chats) start when
 * the chat reaches its inbox, however late the worker got to it.
 */
function changes(chatRow: ChatRow, turn: BotTurn): Partial<ChatRow> {
  const update: Partial<ChatRow> = { version: chatRow.version + 1 };
  if (turn.chat.mode !== chatRow.mode) update.mode = turn.chat.mode;
  if (JSON.stringify(turn.chat.state) !== JSON.stringify(chatRow.state))
    update.state = turn.chat.state;
  if (JSON.stringify(turn.chat.cart) !== JSON.stringify(chatRow.cart))
    update.cart = turn.chat.cart as unknown as ChatRow['cart'];
  for (const effect of turn.effects) {
    if (effect.type === 'release') update.order_id = null;
    if (effect.type === 'handover')
      Object.assign(update, {
        handed_over_at: new Date().toISOString(),
        last_staff_reply_at: null,
        order_id: effect.orderId,
      });
  }
  return update;
}

/** One message of a turn for the chat page's history (apply_chat_turn `p_transcript`). */
interface TranscriptLine {
  direction: 'IN' | 'OUT';
  body: string;
  kind: 'text' | 'tap' | 'other' | 'image' | 'sticker';
  fromBot: boolean;
  /** Meta's id of a photo or sticker: the row starts PENDING and apply_chat_turn queues its download. */
  mediaId?: string;
}

/** The text a bot reply shows: its own, an interactive message's body, a contact card's name. */
const replyText = (reply: BotReply): string => {
  if (reply.kind === 'text') return reply.text;
  if (reply.kind === 'contact') return `Contact: ${reply.name}`;
  const body = (reply.interactive as { body?: { text?: unknown } }).body?.text;
  return typeof body === 'string' && body.trim() ? body : 'Choices';
};

/**
 * What a turn adds to the chat's history besides the inbox's own messages (P16, D10): the customer's message unless the
 * inbox already took it, then the bot's replies. A tap reads as the label the customer saw.
 */
function transcript(row: InboundRow, inbox: string[], replies: BotReply[]): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  if (inbox.length === 0) {
    if (row.type === 'text' && row.body)
      lines.push({ direction: 'IN', body: row.body, kind: 'text', fromBot: false });
    else if (row.type === 'interactive')
      lines.push({
        direction: 'IN',
        body: row.title ?? 'Chose an option',
        kind: 'tap',
        fromBot: false,
      });
    else if (row.media_id && (row.type === 'image' || row.type === 'sticker'))
      // The picture itself is fetched by the media worker (whatsapp.media); the caption, if any, is the body.
      lines.push({
        direction: 'IN',
        // A body is never empty (1–4096): without a caption it is the kind, as an `other` row's is.
        body: row.body ?? row.type,
        kind: row.type,
        fromBot: false,
        mediaId: row.media_id,
      });
    else
      lines.push({
        direction: 'IN',
        // The WhatsApp type (`audio`, `video`, …): the client names it in the staff's language.
        body: row.type,
        kind: 'other',
        fromBot: false,
      });
  }
  for (const reply of replies)
    lines.push({
      direction: 'OUT',
      body: truncateCodePoints(replyText(reply), INBOUND_TEXT_MAX),
      kind: 'text',
      fromBot: true,
    });
  return lines;
}

/**
 * What a turn keeps before it commits: the complaint it opens (once per order for this message, also across a STALE
 * retry) and the messages it hands to the inbox; and the replies to send once it has committed. A job's retry after a
 * failed commit opens no second complaint: the complaint's own refusal is the reply then.
 */
async function durableEffects(
  turn: BotTurn,
  customer: AuthUser | null,
  requestId: string | null,
  reported: Map<string, string | null>,
): Promise<{ replies: BotReply[]; inbox: string[] }> {
  let replies = turn.replies;
  const inbox: string[] = [];
  for (const effect of turn.effects) {
    if (effect.type === 'toInbox') inbox.push(effect.text);
    if (effect.type === 'report' && customer) {
      inbox.push(effect.text);
      if (!reported.has(effect.orderId))
        reported.set(
          effect.orderId,
          await report(customer, effect.orderId, effect.text, requestId),
        );
      const failed = reported.get(effect.orderId);
      // The refusal in the complaint's own words; a handover still goes ahead (its reply is the button).
      if (failed)
        replies = [{ kind: 'text', text: failed }, ...replies.filter((r) => r.kind !== 'text')];
    }
  }
  return { replies, inbox };
}

/** The linked customer's order at this café, or null: someone else's or another café's is "not found" alike. */
async function ownOrder(
  customer: AuthUser,
  orderId: string,
  storeId: string,
): Promise<BotOrder | null> {
  if (!isUuid(orderId)) return null;
  try {
    const order = await getOrder(customer, orderId);
    return order.store_id === storeId ? toBotOrder(order) : null;
  } catch (err) {
    if (err instanceof AppError && err.status === 404) return null;
    throw err;
  }
}

/** Complaints one account may open from the chat in a window: RATE_LIMIT_COMPLAINT_MAX, as on the website. */
const complaintAllowed = memoryLimit('chat-complaint', env.RATE_LIMIT_COMPLAINT_MAX);
const TOO_MANY_COMPLAINTS =
  "You've reported several problems just now. Try again in a few minutes.";
/** A retry's answer when its complaint went to an admin (REVIEW_LIMIT), not the café: who answers is not the café. */
const REPORT_RECEIVED = 'Thanks. We have your report and will answer you in the app.';

/**
 * Opens a complaint about the order as its customer, from the chat; the refusal's text when it cannot. The same
 * message's complaint already open (an earlier try whose turn did not commit) is this one's: no refusal then.
 */
async function report(
  customer: AuthUser,
  orderId: string,
  text: string,
  requestId: string | null,
): Promise<string | null> {
  const body = text.slice(0, LIMITS.complaint.bodyMax);
  // This message's complaint, opened by an earlier try: no refusal, and the café's thanks only when the café has it.
  const retried = async (): Promise<string | null | undefined> => {
    const opened = await orderComplaintOpenedBy(customer.id, orderId, body, requestId);
    if (!opened) return undefined;
    return opened.toStore ? null : REPORT_RECEIVED;
  };
  if (!(await complaintAllowed(customer.id))) {
    const answer = await retried();
    return answer === undefined ? TOO_MANY_COMPLAINTS : answer;
  }
  const ctx: RequestContext = {
    actor: { type: 'USER', id: customer.id, role: customer.role, channel: 'whatsapp' },
    // The webhook's request id the event carried; none is '' here and null in the complaint's event (reportOrder).
    requestId: requestId ?? '',
  };
  try {
    const opened = await reportOrder(customer, orderId, { kind: 'OTHER', body }, ctx);
    // An admin took it (REVIEW_LIMIT): the café does not have it, so its thanks would be wrong.
    return opened.store_id === null ? REPORT_RECEIVED : null;
  } catch (err) {
    if (!(err instanceof AppError) || err.status >= 500) throw err;
    // A retry after the window closed meets that refusal first; the complaint this message opened still stands.
    if (err.code === 'COMPLAINT_EXISTS' || err.code === 'COMPLAINT_WINDOW_CLOSED') {
      const answer = await retried();
      if (answer !== undefined) return answer;
    }
    return err.message;
  }
}

/** Sends the turn's replies in order; one that fails stops the rest (they would read out of order). */
async function sendAll(
  sender: WhatsAppSender,
  from: string,
  to: string,
  replies: BotReply[],
  log: Logger,
  eventRowId: string,
) {
  try {
    for (const reply of replies) {
      if (reply.kind === 'text') await sender.sendText(from, to, reply.text);
      else if (reply.kind === 'interactive')
        await sender.sendInteractive(from, to, reply.interactive);
      else await sender.sendContact(from, to, { name: reply.name, phone: reply.phone });
    }
  } catch (err) {
    log.warn({ err, eventRowId }, 'WhatsApp bot reply failed');
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The inbox (chat.reply)

const windowClosesAt = (chat: Pick<ChatRow, 'last_inbound_at'>) =>
  new Date(new Date(chat.last_inbound_at).getTime() + CHAT_WINDOW_MS).toISOString();

type ChatListRow = Pick<
  ChatRow,
  'id' | 'customer_name' | 'order_id' | 'mode' | 'last_inbound_at' | 'handed_over_at'
>;

const toChatDto = (
  chat: ChatListRow,
  tokens: Map<string, string | null>,
  lastMessage: WhatsAppChatPreviewDto | null = null,
): WhatsAppChatDto => ({
  id: chat.id,
  customerName: chat.customer_name,
  orderId: chat.order_id,
  orderToken: (chat.order_id && tokens.get(chat.order_id)) ?? null,
  mode: chat.mode as WhatsAppChatDto['mode'],
  lastInboundAt: chat.last_inbound_at,
  handedOverAt: chat.handed_over_at,
  windowClosesAt: windowClosesAt(chat),
  lastMessage,
});

const orderTokens = (chats: ChatListRow[], storeId: string) =>
  pickupTokens(
    storeId,
    chats.flatMap((chat) => (chat.order_id ? [chat.order_id] : [])),
  );

/**
 * Whether the store's inbox is on (its chat is on and the café keeps the inbox), and one page of its chats, every mode
 * (P16, D8), the customer's latest message first, each with its newest message. `before` is the previous page's
 * `nextCursor` (`<ISO time>_<id>`); `nextCursor` is null on the last page. Never the customer's number.
 */
export async function listChats(
  storeId: string,
  before?: string,
): Promise<{ inbox: boolean; chats: WhatsAppChatDto[]; nextCursor: string | null }> {
  const store = await chatStore(storeId);
  if (!store?.whatsapp_inbox_enabled) return { inbox: false, chats: [], nextCursor: null };
  const cut = before?.lastIndexOf('_') ?? -1;
  const [{ data }, { data: withStaff }] = await Promise.all([
    supabaseAdmin
      .rpc('list_store_chats', {
        p_store_id: storeId,
        ...(before &&
          cut > 0 && { p_before_at: before.slice(0, cut), p_before_id: before.slice(cut + 1) }),
        p_limit: CHATS_MAX,
      })
      .throwOnError(),
    // The first page also carries the chats the staff have (up to 100, a page: more at once is not expected, as each
    // goes back to the bot after 24 hours), so a customer waiting for an answer never falls past a page of busier bot
    // chats. A later page may list one of them again: the client keeps one by id.
    before
      ? Promise.resolve({ data: [] })
      : supabaseAdmin
          .rpc('list_store_chats', { p_store_id: storeId, p_limit: CHATS_MAX, p_mode: 'STAFF' })
          .throwOnError(),
  ]);
  const page = [...data];
  for (const row of withStaff) if (!page.some((chat) => chat.id === row.id)) page.push(row);
  page.sort(
    (a, b) => b.last_inbound_at.localeCompare(a.last_inbound_at) || b.id.localeCompare(a.id),
  );
  const tokens = await orderTokens(page, storeId);
  const chats = page.map((row) =>
    toChatDto(
      row,
      tokens,
      row.last_body && row.last_at
        ? {
            body: row.last_body,
            at: row.last_at,
            direction: row.last_direction as WhatsAppChatPreviewDto['direction'],
            fromBot: row.last_from_bot ?? false,
            kind: (row.last_kind ?? 'text') as WhatsAppMessageKind,
          }
        : null,
    ),
  );
  const last = data.at(-1);
  return {
    inbox: true,
    chats,
    nextCursor: data.length === CHATS_MAX && last ? `${last.last_inbound_at}_${last.id}` : null,
  };
}

/** One of the store's chats; another store's (or none) is 404. */
async function storeChat(storeId: string, chatId: string): Promise<ChatRow> {
  if (!isUuid(chatId)) throw notFound('Chat not found.');
  const { data } = await supabaseAdmin
    .from('whatsapp_chats')
    .select()
    .eq('id', chatId)
    .eq('store_id', storeId)
    .maybeSingle()
    .throwOnError();
  if (!data) throw notFound('Chat not found.');
  return data;
}

type MessageRow = Tables<'whatsapp_messages'> & {
  upload?: { status: Tables<'media_uploads'>['status'] } | null;
};

/**
 * Past this, a photo still on its way is not coming: both jobs' retries (q_whatsapp, q_media) end well inside it, and
 * one dead-lettered leaves nothing to finish it. Platform constant.
 */
const MEDIA_WAIT_MS = 60 * 60 * 1000;

/** A photo's state for the thread: fetching, then its upload's; gone (purged, swept), refused or stuck reads FAILED. */
export function mediaStatus(row: MessageRow, now = Date.now()): WhatsAppMediaStatus | null {
  if (row.kind !== 'image' && row.kind !== 'sticker') return null;
  const waiting = now - new Date(row.created_at).getTime() < MEDIA_WAIT_MS;
  if (row.media_status === 'PENDING') return waiting ? 'PENDING' : 'FAILED';
  if (row.media_status !== 'STORED' || !row.upload || row.upload.status === 'FAILED')
    return 'FAILED';
  if (row.upload.status === 'PROCESSED') return 'READY';
  return waiting ? 'PENDING' : 'FAILED';
}

const toMessageDto = (row: MessageRow): WhatsAppChatMessageDto => ({
  id: row.id,
  direction: row.direction as WhatsAppChatMessageDto['direction'],
  body: row.body,
  createdAt: row.created_at,
  pending: row.pending,
  fromBot: row.from_bot,
  kind: row.kind as WhatsAppMessageKind,
  mediaStatus: mediaStatus(row),
});

/**
 * A chat with its newest messages, oldest first, whatever its mode (P16: the café reads a chat it cannot answer).
 * `before` pages back: the messages older than that time.
 */
export async function chatThread(storeId: string, chatId: string, before?: string) {
  const chat = await storeChat(storeId, chatId);
  await assertChatsReadable(storeId);
  const [{ data }, tokens] = await Promise.all([
    supabaseAdmin
      .from('whatsapp_messages')
      .select('*, upload:media_uploads (status)')
      .eq('chat_id', chat.id)
      .lt('created_at', before ?? 'infinity')
      .order('created_at', { ascending: false })
      .limit(MESSAGES_MAX)
      .throwOnError(),
    orderTokens([chat], storeId),
  ]);
  return { chat: toChatDto(chat, tokens), messages: data.reverse().map(toMessageDto) };
}

/**
 * The checks every reply and a photo's upload slot pass (P16 PR 07): the café's number live, the chat with its staff,
 * still under the handover the member saw (`handedOverAt`), inside WhatsApp's 24-hour window.
 */
export async function openChat(
  storeId: string,
  chat: ChatRow,
  handedOverAt: string | undefined,
  now = Date.now(),
) {
  const sender = whatsAppSender();
  const store = await liveInbox(storeId);
  const answering = answeringNumber(store, platformNumber());
  if (!sender || !store.chatOn || !answering) throw whatsappNotAvailable();
  if (chat.mode !== 'STAFF' || !store.whatsapp_inbox_enabled) throw chatNotInInbox();
  if (!sameHandover(chat, handedOverAt)) throw chatHandedOverAgain();
  if (new Date(windowClosesAt(chat)).getTime() <= now) throw chatWindowClosed();
  // On the shared number every café writes from one name: its replies say whose they are (D6).
  return {
    sender,
    from: answering.id,
    prefix: answering.shared ? `*${store.name}:* ` : '',
  };
}

/** The store's chat, or 404 (another store's, or none). */
export const storeChatOf = (storeId: string, chatId: string) => storeChat(storeId, chatId);

/** A member's photo upload slot's checks: the chat of this store, open to a reply now. */
export async function openStoreChat(storeId: string, chatId: string, handedOverAt?: string) {
  const chat = await storeChat(storeId, chatId);
  await openChat(storeId, chat, handedOverAt);
  return chat;
}

/**
 * A member's reply, sent from the café's number. 409 CHAT_WINDOW_CLOSED once 24 hours have passed since the customer
 * last wrote (Meta takes only a paid template then); 409 WHATSAPP_NOT_AVAILABLE when the café's number is not live;
 * 409 CHAT_NOT_IN_INBOX when the chat went back to the bot or the café turned its inbox off. The reply is saved
 * (pending, under the draft's `clientKey`) before it is sent, and confirmed after: the same key again returns that
 * reply, and while it is still pending (its send running, or timed out with no answer from Meta) 409
 * REPLY_UNCONFIRMED: it is never sent twice. Meta's definite refusal removes it, so the draft can be sent again.
 * With `handedOverAt`, 409 CHAT_HANDED_OVER_AGAIN once the customer has handed the chat over again since.
 */
export async function replyToChat(
  storeId: string,
  chatId: string,
  body: string,
  userId: string,
  {
    clientKey = randomUUID(),
    handedOverAt,
    photoUploadId,
  }: { clientKey?: string; handedOverAt?: string; photoUploadId?: string } = {},
  now = Date.now(),
): Promise<WhatsAppChatMessageDto> {
  const chat = await storeChat(storeId, chatId);
  const { data: earlier } = await supabaseAdmin
    .from('whatsapp_messages')
    .select('*, upload:media_uploads (status)')
    .eq('chat_id', chat.id)
    .eq('client_key', clientKey)
    .maybeSingle()
    .throwOnError();
  if (earlier) {
    // Saved is not sent: only the send's own answer from Meta confirms a reply, so a pending one is never sent again.
    if (earlier.pending) throw replyUnconfirmed();
    return toMessageDto(earlier);
  }
  const { sender, from, prefix } = await openChat(storeId, chat, handedOverAt, now);
  // The café's name goes before the words on the shared number (D6): both must fit WhatsApp's limit (in characters).
  const limit = photoUploadId ? PHOTO_CAPTION_MAX : INBOUND_TEXT_MAX;
  if ([...(prefix + body)].length > limit)
    throw validationError(
      `Keep it under ${limit - [...prefix].length} characters: your café's name goes first.`,
      'body',
    );
  // A photo (P16 PR 07): the member's own upload for this store, processed, as the JPEG WhatsApp takes. Made before
  // the reply is reserved, so a photo that is not ready reserves nothing.
  let photo: Buffer | null = null;
  if (photoUploadId) {
    const upload = await getUpload({ staffId: userId, chatStoreId: storeId }, photoUploadId);
    photo = await processedJpeg(upload);
    if (!photo)
      throw uploadInvalid(
        upload.status === 'FAILED'
          ? "That photo couldn't be used: choose another."
          : 'The photo is still being prepared. Try again in a moment.',
        'state',
      );
  }
  const { data: saved, error } = await supabaseAdmin
    .from('whatsapp_messages')
    .insert({
      chat_id: chat.id,
      store_id: storeId,
      direction: 'OUT',
      // A body is never empty: a photo without a caption keeps its kind, as a customer's does.
      body: photoUploadId ? body || 'image' : body,
      sent_by: userId,
      client_key: clientKey,
      pending: true,
      ...(photoUploadId && {
        kind: 'image',
        media_status: 'STORED',
        media_upload_id: photoUploadId.toLowerCase(),
      }),
    })
    .select()
    .single();
  // The same draft sent twice at once: the other request owns the send; this one answers with its reply.
  if (error?.code === '23505')
    return replyToChat(
      storeId,
      chatId,
      body,
      userId,
      { clientKey, handedOverAt, photoUploadId },
      now,
    );
  if (error) throw error;
  // Checked again now the reply is reserved: a release and a new handover between the first read and the insert keep
  // it from going out under the new one. One after this point meets a send already under way.
  // Nothing has been sent until sendText starts: a failed check frees the reservation, so the key can be sent again.
  const unreserve = () =>
    supabaseAdmin
      .from('whatsapp_messages')
      .delete()
      .eq('id', saved.id)
      .eq('pending', true)
      .throwOnError();
  const reserved = await storeChat(storeId, chatId).catch(async (err: unknown) => {
    await unreserve();
    throw err;
  });
  if (reserved.mode !== 'STAFF' || !sameHandover(reserved, handedOverAt)) {
    await unreserve();
    throw reserved.mode !== 'STAFF' ? chatNotInInbox() : chatHandedOverAgain();
  }
  // A photo goes up to Meta first: an upload reaches nobody, so any failure of it frees the draft for another send.
  let mediaId: string | undefined;
  if (photo)
    mediaId = await sender.uploadMedia(from, photo, 'image/jpeg').catch(async (err: unknown) => {
      await unreserve();
      throw err;
    });
  // The upload took a while: a release or a new handover since keeps the photo from going out under it.
  if (mediaId) {
    const still = await storeChat(storeId, chatId).catch(async (err: unknown) => {
      await unreserve();
      throw err;
    });
    if (still.mode !== 'STAFF' || !sameHandover(still, handedOverAt)) {
      await unreserve();
      throw still.mode !== 'STAFF' ? chatNotInInbox() : chatHandedOverAgain();
    }
  }
  try {
    if (mediaId)
      await sender.sendImage(
        from,
        chat.wa_id,
        mediaId,
        body ? prefix + body : prefix.trim() || undefined,
      );
    else await sender.sendText(from, chat.wa_id, prefix + body);
  } catch (err) {
    // A timeout or a lost answer may have reached the customer: the reply stays pending (shown "not confirmed") and
    // its key is never sent again. Only Meta's definite refusal frees the draft for another send.
    if (!(err instanceof IntegrationError) || err.retryable) throw err;
    await supabaseAdmin
      .from('whatsapp_messages')
      .delete()
      .eq('id', saved.id)
      .eq('pending', true)
      .throwOnError();
    throw err;
  }
  await confirmReply(saved.id, now);
  return toMessageDto({
    ...saved,
    pending: false,
    upload: photoUploadId ? { status: 'PROCESSED' } : null,
  });
}

/** The store's inbox as it is now (not the cached store): a send or a read obeys the café's switch at once. */
/** A switched-off inbox (or chat) is read by no one, even by a member who kept a chat's link: 409 CHAT_NOT_IN_INBOX. */
export async function assertChatsReadable(storeId: string) {
  const inbox = await liveInbox(storeId);
  if (!inbox.chatOn || !inbox.whatsapp_inbox_enabled) throw chatNotInInbox();
}

async function liveInbox(storeId: string) {
  const [{ data: store }, chatOn] = await Promise.all([
    supabaseAdmin
      .from('stores')
      .select(
        'name, whatsapp_phone_number_id, whatsapp_number, whatsapp_status, whatsapp_shared, whatsapp_inbox_enabled',
      )
      .eq('id', storeId)
      .single()
      .throwOnError(),
    isEnabled('whatsapp_chat', { storeId }),
  ]);
  return { ...store, chatOn };
}

const confirmReply = (messageId: string, now: number) =>
  supabaseAdmin
    .rpc('confirm_chat_reply', { p_message_id: messageId, p_at: new Date(now).toISOString() })
    .throwOnError();

/** Whether the chat is still on the handover the member saw (none given: any). */
const sameHandover = (chat: ChatRow, handedOverAt: string | undefined) =>
  handedOverAt === undefined ||
  (chat.handed_over_at !== null &&
    new Date(chat.handed_over_at).getTime() === new Date(handedOverAt).getTime());

/**
 * "Hand back to the bot": the chat leaves the inbox. Idempotent: a chat already with the bot is left as it is. With
 * `handedOverAt`, a chat the customer has handed over again since is 409 CHAT_HANDED_OVER_AGAIN and stays.
 */
export async function releaseChat(
  storeId: string,
  chatId: string,
  handedOverAt?: string,
): Promise<void> {
  const chat = await storeChat(storeId, chatId);
  if (chat.mode === 'STAFF' && !sameHandover(chat, handedOverAt)) throw chatHandedOverAgain();
  let release = supabaseAdmin
    .from('whatsapp_chats')
    .update({ mode: 'BOT', state: {}, order_id: null })
    .eq('id', chat.id)
    // Already with the bot (a repeated release): a newer interaction's state is not cleared.
    .eq('mode', 'STAFF');
  // A handover between the read and this write is left with the inbox too.
  if (handedOverAt !== undefined) release = release.eq('handed_over_at', handedOverAt);
  const { data: released } = await release.select('id').throwOnError();
  if (released.length > 0 || handedOverAt === undefined) return;
  // Nothing changed: already with the bot (idempotent), or handed over again between the read and the write.
  if ((await storeChat(storeId, chatId)).mode === 'STAFF') throw chatHandedOverAgain();
}
