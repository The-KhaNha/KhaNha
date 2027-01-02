import { createHash, randomInt } from 'node:crypto';
import { PostgrestError } from '@supabase/supabase-js';
import type { Logger } from 'pino';
import { quietReason, templateById, WHATSAPP_TEMPLATE_LANGUAGE } from '../domain/notifications';
import { whatsAppSender } from '../integrations/whatsapp';
import { parseInbound, verifySignature } from '../integrations/whatsapp/port';
import {
  WHATSAPP_LINK_CODE_MINUTES,
  type StoreWhatsAppInput,
  type WhatsAppStatus,
} from '../schemas/whatsapp.schema';
import type { OrderWhatsAppLinkDto, StoreWhatsAppDto, WhatsAppLinkDto } from '../types/api';
import type { AuthUser, RequestContext } from '../types/auth';
import { env } from '../utils/env';
import { logger } from '../utils/logger';
import {
  IntegrationError,
  notFound,
  whatsappNotAvailable,
  whatsappNumberTaken,
} from '../utils/errors';
import { supabaseAdmin } from '../utils/supabase';
import { isEnabled } from './flags.service';
import { notificationForSend, orderFacts, whatsappOn } from './notification.service';
import { getOrder } from './order.service';
import { getActiveStore, invalidateStore } from './store.service';
import { chatTurn, platformNumber, touchChat } from './whatsappChat.service';
import { needsPicker, pickCafe, routeNow } from './whatsappPicker.service';
import { answeringNumber } from '../domain/whatsappNumber';
import { audited } from './team.service';

// WhatsApp (P7-B.3a, ADR-013, docs/JOBS.md "WhatsApp"). Phone numbers, WhatsApp ids, message texts and link codes
// are a person's: none of them is ever logged, put in an event's payload or cached.

// ---------------------------------------------------------------------------------------------------------------------
// The webhook

export interface InboundCounts {
  received: number;
  stored: number;
  repeats: number;
  unknownNumber: number;
  limited: number;
}

/**
 * One signed webhook delivery: each message is stored once (its id) and queued for the worker, and nothing else runs
 * here. Null when the signature does not match the raw body: nothing is stored. A body that is not Meta's shape, or
 * holds only status updates, is no messages.
 */
export async function receiveWebhook(
  rawBody: Buffer,
  signature: string | undefined,
  requestId: string,
  /** The per-sender limit (middleware/rateLimit.ts whatsappInboundLimiter). */
  allowed: (sender: string) => Promise<boolean>,
): Promise<InboundCounts | null> {
  if (!verifySignature(rawBody, signature, env.WHATSAPP_APP_SECRET)) return null;
  let body: unknown;
  try {
    body = JSON.parse(rawBody.toString('utf8'));
  } catch {
    body = null;
  }
  const messages = parseInbound(body);
  const counts: InboundCounts = {
    received: messages.length,
    stored: 0,
    repeats: 0,
    unknownNumber: 0,
    limited: 0,
  };
  for (const message of messages) {
    // A message already stored (Meta redelivering a batch after a failure) costs the sender nothing: only new
    // messages spend the allowance, so a retry cannot push the rest of the batch past it.
    const { data: stored } = await supabaseAdmin
      .from('whatsapp_events')
      .select('id')
      .eq('message_id', message.messageId)
      .maybeSingle()
      .throwOnError();
    if (stored) {
      counts.repeats += 1;
      continue;
    }
    if (!(await allowed(message.waId))) {
      counts.limited += 1;
      continue;
    }
    const { data } = await supabaseAdmin
      .rpc('record_whatsapp_event', {
        p_message_id: message.messageId,
        p_phone_number_id: message.phoneNumberId,
        p_wa_id: message.waId,
        // Nullable in the function; the generated argument type cannot say so.
        p_sender_phone: message.senderPhone as string,
        p_type: message.type,
        p_body: message.text as string,
        p_request_id: requestId,
        p_sender_name: message.senderName ?? undefined,
        p_sent_at: message.sentAt ?? undefined,
        p_title: message.title ?? undefined,
        p_media_id: message.media?.id,
        p_media_mime: message.media?.mime,
        p_shared_number_id: env.WHATSAPP_PLATFORM_PHONE_NUMBER_ID,
      })
      .throwOnError();
    // NEEDS_STORE: on the shared number with no café chosen yet; the worker asks which (P16 PR 02).
    if (data === 'NEW' || data === 'NEEDS_STORE') counts.stored += 1;
    else if (data === 'REPEAT') counts.repeats += 1;
    else counts.unknownNumber += 1;
  }
  return counts;
}

/** Meta's verification GET: the challenge back when the token matches, else null. */
export function verificationChallenge(query: Record<string, unknown>): string | null {
  const token = env.WHATSAPP_VERIFY_TOKEN;
  const challenge = query['hub.challenge'];
  if (!token || query['hub.mode'] !== 'subscribe' || typeof challenge !== 'string') return null;
  const given = query['hub.verify_token'];
  if (typeof given !== 'string') return null;
  const hash = (value: string) => createHash('sha256').update(value).digest();
  // Hashed first so the comparison takes the same time whatever the lengths.
  if (!hash(given).equals(hash(token))) return null;
  // Meta sends a number; anything else is not echoed.
  return /^\d{1,32}$/.test(challenge) ? challenge : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// A store's number (admin)

const STORE_WHATSAPP_SELECT =
  'id, name, whatsapp_phone_number_id, whatsapp_number, whatsapp_status, whatsapp_shared, brand:brands!stores_brand_id_fkey!inner(name)';

type StoreWhatsAppRow = {
  id: string;
  name: string;
  whatsapp_phone_number_id: string | null;
  whatsapp_number: string | null;
  whatsapp_status: string;
  whatsapp_shared: boolean;
  brand: { name: string };
};

const toStoreWhatsAppDto = (row: StoreWhatsAppRow): StoreWhatsAppDto => ({
  storeId: row.id,
  storeName: row.name,
  brandName: row.brand.name,
  phoneNumberId: row.whatsapp_phone_number_id,
  number: row.whatsapp_number,
  status: row.whatsapp_status as WhatsAppStatus,
  shared: row.whatsapp_shared,
});

/** Every branch (not templates) with its WhatsApp number, by brand and name. Never cached: the numbers are an admin's. */
export async function listStoreWhatsApp(): Promise<StoreWhatsAppDto[]> {
  const { data } = await supabaseAdmin
    .from('stores')
    .select(STORE_WHATSAPP_SELECT)
    .eq('is_template', false)
    .order('name')
    .throwOnError();
  return data.map(toStoreWhatsAppDto);
}

/** Records the number Meta approved for a store and its state; audited (store_whatsapp.changed). */
export async function setStoreWhatsApp(
  storeId: string,
  input: StoreWhatsAppInput,
  ctx: RequestContext,
): Promise<StoreWhatsAppDto> {
  let row: StoreWhatsAppRow | null;
  try {
    const { data } = await audited(
      supabaseAdmin
        .from('stores')
        .update({
          whatsapp_phone_number_id: input.phoneNumberId,
          whatsapp_number: input.number,
          whatsapp_status: input.status,
          ...(input.shared !== undefined && { whatsapp_shared: input.shared }),
        })
        .eq('id', storeId)
        .eq('is_template', false)
        .select(STORE_WHATSAPP_SELECT)
        .maybeSingle(),
      ctx,
    ).throwOnError();
    row = data;
  } catch (err) {
    if (err instanceof PostgrestError && err.code === '23505') throw whatsappNumberTaken();
    throw err;
  }
  if (!row) throw notFound('Store not found.');
  // The public store read carries the live number.
  invalidateStore(storeId);
  return toStoreWhatsAppDto(row);
}

// ---------------------------------------------------------------------------------------------------------------------
// Linking a chat (the customer)

/** No 0/O or 1/I: the code is read in a chat, and may be typed by hand. 8 characters, 40 bits. */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const LINK_COMMAND = new RegExp(`^LINK\\s+([${CODE_ALPHABET}]{${CODE_LENGTH}})$`, 'i');

/**
 * The events that are ever handled, as a PostgREST filter: any with a store; on the shared number, also one with no café
 * yet (the picker handles it, P16). One to a number no store holds is recorded only.
 */
const handledEvents = () => {
  const shared = platformNumber().id;
  return `store_id.not.is.null${shared ? `,phone_number_id.eq.${shared}` : ''}`;
};

const isStop = (row: { type: string; body: string | null }) =>
  row.type === 'text' && /^stop$/i.test((row.body ?? '').trim());

/** Whether a LINK sent before this message is still unhandled (its job failed or has not run). */
async function linkWaiting(row: { wa_id: string; received_at: string }) {
  const { data } = await supabaseAdmin
    .from('whatsapp_events')
    .select('body')
    .eq('wa_id', row.wa_id)
    .eq('type', 'text')
    .is('handled_at', null)
    .or(handledEvents())
    .lt('received_at', row.received_at)
    .ilike('body', 'link%')
    .throwOnError();
  return data.some((event) => LINK_COMMAND.test((event.body ?? '').trim()));
}

export const hashLinkCode = (code: string) =>
  createHash('sha256').update(code.toUpperCase()).digest('hex');

/**
 * The number the customer links through, the one the café answers on (its own LIVE one, or the shared KhaNha number,
 * P16), else 409 WHATSAPP_NOT_AVAILABLE.
 */
async function liveNumber(storeId: string, userId: string): Promise<string> {
  const store = await getActiveStore(storeId);
  const number = answeringNumber(store, platformNumber())?.number;
  if (!number || !(await whatsappOn(storeId, userId))) throw whatsappNotAvailable();
  return number;
}

/**
 * A new link code for the caller (replacing any earlier one), valid WHATSAPP_LINK_CODE_MINUTES, as a wa.me link that
 * opens the café's chat with "LINK <code>" typed in. Only the code's hash is stored.
 */
export async function createLinkCode(
  userId: string,
  storeId: string,
  now = Date.now(),
): Promise<WhatsAppLinkDto> {
  const number = await liveNumber(storeId, userId);
  const code = Array.from(
    { length: CODE_LENGTH },
    () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
  ).join('');
  const expiresAt = new Date(now + WHATSAPP_LINK_CODE_MINUTES * 60 * 1000).toISOString();
  await supabaseAdmin
    .from('whatsapp_link_codes')
    .upsert(
      {
        user_id: userId,
        code_hash: hashLinkCode(code),
        expires_at: expiresAt,
        used_at: null,
        created_at: new Date(now).toISOString(),
      },
      { onConflict: 'user_id' },
    )
    .throwOnError();
  return { url: `https://wa.me/${number}?text=${encodeURIComponent(`LINK ${code}`)}`, expiresAt };
}

/**
 * "Get updates on WhatsApp?" on an order page, tapped (P7-B PR 26). An order that came from the chat's "Review and pay"
 * links that chat at once when the account's phone is proved and is the number the chat wrote from
 * (link_whatsapp_from_order); otherwise, or when another account has the chat, the customer gets a link code to send
 * from the chat, as from any page. Someone else's order is 404. Never proves a phone.
 */
export async function linkWhatsAppFromOrder(
  user: AuthUser,
  orderId: string,
  ctx: RequestContext,
): Promise<OrderWhatsAppLinkDto> {
  const order = await getOrder(user, orderId);
  // getOrder also opens a store's orders to its staff; this offer is the customer's own (PERMISSIONS.md).
  if (order.user_id !== user.id) throw notFound('Order not found.');
  await liveNumber(order.store_id, user.id);
  const { data, error } = await supabaseAdmin.rpc('link_whatsapp_from_order', {
    p_user_id: user.id,
    p_order_id: order.id,
    p_request_id: ctx.requestId,
  });
  if (data === 'LINKED') return { linked: true };
  // The one tap is an extra: when it fails, the ordinary link code still opens the chat, as it did before this offer.
  if (error) logger.warn({ err: error, requestId: ctx.requestId }, 'One-tap WhatsApp link failed');
  return { linked: false, link: await createLinkCode(user.id, order.store_id) };
}

/** Order updates on or off for the caller's linked chat; no chat linked is 404. */
export async function setWhatsAppUpdates(
  userId: string,
  updates: boolean,
  ctx: RequestContext,
): Promise<void> {
  const { data } = await audited(
    supabaseAdmin
      .from('profiles')
      .update({ whatsapp_opt_in_at: updates ? new Date().toISOString() : null })
      .eq('id', userId)
      .not('whatsapp_id', 'is', null)
      .select('id'),
    ctx,
  ).throwOnError();
  if (data.length === 0) throw notFound('No WhatsApp chat is linked.');
}

/** Unlinks the caller's chat and ends its consent. The phone stays verified: it was. Idempotent. */
export async function unlinkWhatsApp(userId: string, ctx: RequestContext): Promise<void> {
  await audited(
    supabaseAdmin
      .from('profiles')
      .update({ whatsapp_id: null, whatsapp_opt_in_at: null })
      .eq('id', userId),
    ctx,
  ).throwOnError();
}

// ---------------------------------------------------------------------------------------------------------------------
// The worker

const REPLY = {
  LINKED:
    "Your chat is linked. You'll get updates about your orders here. Send STOP to turn them off.",
  INVALID: `That code didn't work. Get a new one in the app and send it within ${WHATSAPP_LINK_CODE_MINUTES} minutes.`,
  TAKEN: 'This chat is already linked to another account. Disconnect it there first.',
  STOPPED: 'Order updates on WhatsApp are off. You can turn them back on in your profile.',
  NOT_LINKED: 'This chat is not linked to an account, so it gets no order updates.',
} as const;

/**
 * One stored inbound message (`whatsapp.received`). `LINK <code>` links the chat, `STOP` clears its consent and
 * nothing else; anything else is the bot's (whatsappChat.service.ts chatTurn, which marks the row handled in the same
 * transaction as the turn, so a failed turn is retried). Done once: a redelivered job finds the row handled. A
 * command's reply goes after the row is marked, so a retry never repeats an answer; a failed reply is lost.
 */
/** Most older messages one handles first: a backlog past it waits for its own jobs. */
const OLDER_MAX = 20;

export async function handleInbound(eventRowId: string, requestId: string | null, log: Logger) {
  const { data: row } = await supabaseAdmin
    .from('whatsapp_events')
    .select(
      'id, store_id, wa_id, sender_phone, sender_name, type, body, title, handled_at, phone_number_id, received_at, sent_at, media_id, media_mime',
    )
    .eq('id', eventRowId)
    .maybeSingle()
    .throwOnError();
  if (!row || row.handled_at) return 'skipped';

  // Jobs run concurrently, so a STOP can reach here before the LINK sent ahead of it and be lost on a chat not yet
  // linked, and a message after a café choice would route before it (P16). Every older unhandled message goes first,
  // oldest first, each tried once here (each call does the same for its own elders).
  const tried = new Set<string>();
  for (let i = 0; i < OLDER_MAX; i++) {
    const { data: older } = await supabaseAdmin
      .from('whatsapp_events')
      .select('id')
      .eq('wa_id', row.wa_id)
      .is('handled_at', null)
      .or(handledEvents())
      .lt('received_at', row.received_at)
      .order('received_at')
      .limit(tried.size + 1)
      .throwOnError();
    const next = older.find((event) => !tried.has(event.id));
    if (!next) break;
    tried.add(next.id);
    // A message waits for the ones before it (a complaint's text needs its "Report a problem" tap). Only a STOP goes
    // past an older failure, and never past a LINK still waiting: that LINK says whose updates the STOP turns off.
    await handleInbound(next.id, requestId, log).catch(async (err: unknown) => {
      if (!isStop(row) || (await linkWaiting(row))) throw err;
      log.warn({ err, eventRowId: next.id }, 'Older WhatsApp message failed');
    });
  }

  // The chat's two keys: Meta's business-scoped id when it sent one (else the number), and the number. A chat linked
  // while Meta sent only the number moves to the id the first time it arrives with one.
  const keys = [row.wa_id, ...(row.sender_phone ? [row.sender_phone] : [])];
  if (row.sender_phone && row.wa_id !== row.sender_phone) {
    const { error } = await supabaseAdmin
      .from('profiles')
      .update({ whatsapp_id: row.wa_id })
      .eq('whatsapp_id', row.sender_phone);
    // Another account already holds the id (a race): the number stays the key, and STOP still matches it.
    if (error && error.code !== '23505') throw error;
  }

  // A tap's id is never a command: only typed text is.
  const text = row.type === 'text' ? (row.body ?? '').trim() : '';
  const link = LINK_COMMAND.exec(text);
  let reply: keyof typeof REPLY | null = null;
  if (link?.[1]) {
    const { data } = await supabaseAdmin
      .rpc('link_whatsapp', {
        p_code_hash: hashLinkCode(link[1]),
        p_wa_id: row.wa_id,
        p_sender_phone: row.sender_phone as string,
        p_request_id: requestId ?? undefined,
      })
      .throwOnError();
    reply = data as 'LINKED' | 'INVALID' | 'TAKEN';
  } else if (isStop(row)) {
    const { data: stopped } = await supabaseAdmin
      .from('profiles')
      .update({ whatsapp_opt_in_at: null })
      .in('whatsapp_id', keys)
      .select('id')
      .throwOnError();
    reply = stopped.length > 0 ? 'STOPPED' : 'NOT_LINKED';
  }

  if (!reply) {
    // On the shared number with no café chosen yet (P16): the picker asks which, or starts the one named.
    const routed = await routeNow(row);
    const handled = (await needsPicker(routed))
      ? await pickCafe(routed, requestId, log)
      : await chatTurn(routed, requestId, log);
    log.info({ eventRowId, command: 'none', handled }, 'WhatsApp message handled');
    return handled;
  }
  // The customer wrote: an open chat's window runs from this message too. Before the mark, so a failure here is retried.
  await touchChat(row);
  const { data: marked } = await supabaseAdmin
    .from('whatsapp_events')
    .update({ handled_at: new Date().toISOString() })
    .eq('id', row.id)
    .is('handled_at', null)
    .select('id')
    .throwOnError();
  const sender = whatsAppSender();
  if (marked.length > 0 && sender) {
    await sender.sendText(row.phone_number_id, row.wa_id, REPLY[reply]).catch((err: unknown) => {
      log.warn({ err, eventRowId, reply }, 'WhatsApp reply failed');
    });
  }
  log.info({ eventRowId, command: reply, handled: reply }, 'WhatsApp message handled');
  return reply;
}

type SendResult = 'sent' | 'skipped' | 'capped';

/**
 * One `whatsapp.send` from create_notification: the notification's template, from the order's café's number, to the
 * customer's linked chat. Everything is checked again on every try (the flag, the chat and its consent, the store's
 * live number, staleness), then a place under the month's cap is claimed. A provider failure throws for the runner,
 * which retries with backoff and then dead-letters; a repeat after a send sends nothing.
 */
export async function sendWhatsAppNotification(
  notificationId: string,
  occurredAt: string,
  log: Logger,
  clock: () => number = Date.now,
  /** Unused: a retryable failure keeps its place under the cap on every try (jobs/whatsapp.ts may stop passing it). */
  _lastAttempt = false,
): Promise<SendResult> {
  const skipped = (reason: string): SendResult => {
    log.debug({ notificationId, reason }, 'WhatsApp skipped');
    return 'skipped';
  };
  const sender = whatsAppSender();
  if (!sender) return skipped('off');
  const notification = await notificationForSend(notificationId);
  if (!notification?.store_id) return skipped('purged');
  const storeId = notification.store_id;
  if (!(await isEnabled('notifications_whatsapp', { storeId, userId: notification.user_id })))
    return skipped('off');
  const template = templateById(notification.type);
  const { orderId } = notification.data as { orderId?: string };
  const found = orderId ? await orderFacts(orderId) : null;
  if (!template?.whatsapp || !found) return skipped('orphaned');
  if (quietReason(template, { occurredAt, status: found.order.status, now: clock() }))
    return skipped('quiet');

  const [{ data: profile }, { data: store }] = await Promise.all([
    supabaseAdmin
      .from('profiles')
      .select('whatsapp_id, whatsapp_opt_in_at')
      .eq('id', notification.user_id)
      .maybeSingle()
      .throwOnError(),
    supabaseAdmin
      .from('stores')
      .select('whatsapp_phone_number_id, whatsapp_number, whatsapp_status, whatsapp_shared')
      .eq('id', storeId)
      .maybeSingle()
      .throwOnError(),
  ]);
  if (!profile?.whatsapp_id || !profile.whatsapp_opt_in_at) return skipped('not linked');
  // From the café's own LIVE number, else the shared KhaNha number it is on (P16, D2); the template names the café.
  const from = store && answeringNumber(store, platformNumber())?.id;
  if (!from) return skipped('no number');

  const { data: claim } = await supabaseAdmin
    .rpc('claim_whatsapp_send', {
      p_notification_id: notificationId,
      p_store_id: storeId,
      p_now: new Date(clock()).toISOString(),
    })
    .throwOnError();
  if (claim === 'SENT') return skipped('sent');
  if (claim === 'CAPPED') {
    // Every send past the cap says so; the cap is an admin's choice and this is the sign it is too low.
    log.info({ notificationId }, 'WhatsApp monthly cap reached');
    return 'capped';
  }
  try {
    await sender.sendTemplate(from, profile.whatsapp_id, {
      name: template.whatsapp.name,
      language: WHATSAPP_TEMPLATE_LANGUAGE,
      bodyParams: template.whatsapp.params(found.facts),
      urlButtonSuffix: found.facts.id,
    });
  } catch (err) {
    // Only a refusal Meta confirmed gives this try's place under the month's cap back. A retryable failure may be an
    // accepted send whose answer was lost, so its place stays and the retry takes another: the cap can overcount by
    // those places until the 62-day purge, never undercount.
    if (!(err instanceof IntegrationError && err.retryable))
      await supabaseAdmin
        .rpc('release_whatsapp_send', { p_notification_id: notificationId })
        .throwOnError();
    throw err;
  }
  await supabaseAdmin
    .from('whatsapp_sends')
    .update({ sent_at: new Date(clock()).toISOString() })
    .eq('notification_id', notificationId)
    .throwOnError();
  // One line per send: the month's bill.
  log.info({ notificationId, template: template.whatsapp.name }, 'WhatsApp sent');
  return 'sent';
}
