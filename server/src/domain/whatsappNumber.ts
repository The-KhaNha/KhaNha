/**
 * Which WhatsApp number a café answers on (P16, D2): its own once LIVE, else the platform's shared KhaNha number when an
 * admin put it there, else none. Pure: the platform's id and digits come from the deployment (env).
 */
export interface NumberFacts {
  whatsapp_status: string;
  whatsapp_phone_number_id: string | null;
  whatsapp_number: string | null;
  whatsapp_shared: boolean;
}
export interface PlatformNumber {
  id?: string;
  number?: string;
}

/** Meta's id of the number the café answers on, and whether it is the shared one; null when it has none. */
export function answeringNumber(
  store: NumberFacts,
  platform: PlatformNumber,
): { id: string; number: string | null; shared: boolean } | null {
  if (store.whatsapp_status === 'LIVE' && store.whatsapp_phone_number_id)
    return { id: store.whatsapp_phone_number_id, number: store.whatsapp_number, shared: false };
  if (store.whatsapp_shared && platform.id)
    return { id: platform.id, number: platform.number ?? null, shared: true };
  return null;
}

/**
 * The link that opens the café's chat: its own number as is; the shared number with the café's name and slug typed in,
 * which the bot reads to start on that café (D3a). Null without a number to link to.
 */
export function chatUrl(
  store: NumberFacts & { name: string; slug: string },
  platform: PlatformNumber,
): string | null {
  const answering = answeringNumber(store, platform);
  if (!answering?.number) return null;
  const base = `https://wa.me/${answering.number}`;
  return answering.shared
    ? `${base}?text=${encodeURIComponent(`${store.name} (${store.slug})`)}`
    : base;
}

/** The slug a customer's first message names, in brackets at its end ("Sakura Corner (sakura-corner)"); else null. */
export function slugInMessage(text: string | null): string | null {
  const match = /\(([a-z0-9][a-z0-9-]{0,62})\)\s*$/i.exec(text ?? '');
  return match?.[1]?.toLowerCase() ?? null;
}
