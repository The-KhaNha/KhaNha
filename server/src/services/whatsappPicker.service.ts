import type { Logger } from 'pino';
import { cafePicker, pickerTap } from '../domain/whatsappBot';
import { answeringNumber, slugInMessage } from '../domain/whatsappNumber';
import { whatsAppSender } from '../integrations/whatsapp';
import { supabaseAdmin } from '../utils/supabase';
import {
  chatTurn,
  markHandled,
  platformNumber,
  sharedCafes,
  type InboundRow,
} from './whatsappChat.service';

/** A café answering on its own LIVE number: which one (null when it answers on the shared number, or none). */
async function ownNumber(storeId: string): Promise<string | null> {
  const { data: store } = await supabaseAdmin
    .from('stores')
    .select('whatsapp_phone_number_id, whatsapp_number, whatsapp_status, whatsapp_shared')
    .eq('id', storeId)
    .maybeSingle()
    .throwOnError();
  const answering = store && answeringNumber(store, platformNumber());
  return answering && !answering.shared ? answering.id : null;
}

/**
 * The café a message on the shared number is for, read when it is handled (P16): the customer's route now, after their
 * earlier messages (handleInbound runs those first), not the one recorded when it arrived, so a photo sent just after
 * another café's link goes to that café. A café whose own LIVE number is the platform's keeps its messages.
 */
export async function routeNow(row: InboundRow): Promise<InboundRow> {
  if (row.phone_number_id !== platformNumber().id) return row;
  if (row.store_id && (await ownNumber(row.store_id)) === row.phone_number_id) return row;
  const { data: route } = await supabaseAdmin
    .from('whatsapp_routes')
    .select('store_id')
    .eq('phone_number_id', row.phone_number_id)
    .eq('wa_id', row.wa_id)
    .maybeSingle()
    .throwOnError();
  const storeId = route?.store_id ?? null;
  if (storeId !== row.store_id)
    await supabaseAdmin
      .from('whatsapp_events')
      .update({ store_id: storeId })
      .eq('id', row.id)
      .throwOnError();
  return { ...row, store_id: storeId };
}

/**
 * Whether a message is the picker's (P16 PR 02): on the shared number, the customer has no café, the one remembered no
 * longer answers there (it went LIVE on another number, left the shared one, or its chat is off), or the message's link
 * names another café on it (a QR code starts on its café, D3a). Read after routeNow.
 */
export async function needsPicker(row: InboundRow): Promise<boolean> {
  if (!row.store_id) return true;
  if (row.phone_number_id !== platformNumber().id) return false;
  const own = await ownNumber(row.store_id);
  if (own) return own !== row.phone_number_id;
  const cafes = await sharedCafes();
  if (!cafes.some((c) => c.id === row.store_id)) return true;
  // A tap on an earlier picker: a page of it, or another café still on the number.
  const tap = row.type === 'interactive' ? pickerTap(row.body) : null;
  if (tap)
    return (
      'page' in tap || (tap.storeId !== row.store_id && cafes.some((c) => c.id === tap.storeId))
    );
  const slug = row.type === 'text' ? slugInMessage(row.body) : null;
  if (!slug) return false;
  const { data: named } = await supabaseAdmin
    .from('stores')
    .select('id')
    .eq('slug', slug)
    .maybeSingle()
    .throwOnError();
  return named !== null && named.id !== row.store_id && cafes.some((c) => c.id === named.id);
}

/**
 * A message on the shared KhaNha number from a customer who has not chosen a café (P16 PR 02, D3): the café named in
 * brackets by its link ("Sakura Corner (sakura-corner)") or tapped in the picker is chosen, and its greeting answers
 * in the same job; anything else gets "Which café?". A tap names a café only if it is in the list now (the bot trusts no
 * tap). The route is written before the turn, so a failed turn retried finds the café already chosen.
 */
export async function pickCafe(
  row: InboundRow,
  requestId: string | null,
  log: Logger,
): Promise<string> {
  const sender = whatsAppSender();
  if (!sender || row.phone_number_id !== platformNumber().id) {
    await markHandled(row.id);
    return 'seen';
  }
  const cafes = await sharedCafes();
  const tap = row.type === 'interactive' ? pickerTap(row.body) : null;
  let chosen = tap && 'storeId' in tap ? cafes.find((c) => c.id === tap.storeId) : undefined;
  const slug = row.type === 'text' ? slugInMessage(row.body) : null;
  if (!chosen && slug) {
    const { data } = await supabaseAdmin
      .from('stores')
      .select('id')
      .eq('slug', slug)
      .maybeSingle()
      .throwOnError();
    chosen = cafes.find((c) => c.id === data?.id);
  }

  // With the picker the customer has no café on this number, or is leaving one: no café keeps their chat with its staff
  // (one thread, one café; D5), also after a "Switch café" whose turn failed once its route was gone.
  const others = [
    ...new Set([...cafes.map((c) => c.id), ...(row.store_id ? [row.store_id] : [])]),
  ].filter((id) => id !== chosen?.id);
  if (others.length > 0)
    await supabaseAdmin
      .from('whatsapp_chats')
      .update({ mode: 'BOT', state: {}, order_id: null })
      .in('store_id', others)
      .eq('wa_id', row.wa_id)
      .eq('mode', 'STAFF')
      .throwOnError();

  if (chosen) {
    // A job that lost the race to another run of this message writes nothing: a stale choice never overwrites a newer one.
    // ponytail: a read, not a lock; handleInbound's oldest-first order leaves only a redelivered job to race.
    const { data: event } = await supabaseAdmin
      .from('whatsapp_events')
      .select('handled_at')
      .eq('id', row.id)
      .single()
      .throwOnError();
    if (event.handled_at) return 'repeat';

    await supabaseAdmin
      .from('whatsapp_routes')
      .upsert(
        {
          phone_number_id: row.phone_number_id,
          wa_id: row.wa_id,
          store_id: chosen.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'phone_number_id,wa_id' },
      )
      .throwOnError();
    await supabaseAdmin
      .from('whatsapp_events')
      .update({ store_id: chosen.id })
      .eq('id', row.id)
      .throwOnError();
    log.info({ eventRowId: row.id, storeId: chosen.id }, 'WhatsApp café chosen');
    return chatTurn({ ...row, store_id: chosen.id }, requestId, log, { greet: true });
  }

  // Marked first, as a command's reply is: a retry never asks twice; a failed send is lost.
  const { data: marked } = await supabaseAdmin
    .from('whatsapp_events')
    .update({ handled_at: new Date().toISOString() })
    .eq('id', row.id)
    .is('handled_at', null)
    .select('id')
    .throwOnError();
  if (marked.length === 0) return 'repeat';
  for (const reply of cafePicker(cafes, tap && 'page' in tap ? tap.page : 0)) {
    const send =
      reply.kind === 'interactive'
        ? sender.sendInteractive(row.phone_number_id, row.wa_id, reply.interactive)
        : reply.kind === 'text'
          ? sender.sendText(row.phone_number_id, row.wa_id, reply.text)
          : null;
    await send?.catch((err: unknown) => {
      log.warn({ err, eventRowId: row.id }, 'WhatsApp café picker not sent');
    });
  }
  return 'picker';
}
