import { env } from '../../utils/env';
import { fakeWhatsAppSender, type FakeWhatsAppSender } from './fake';
import { metaWhatsAppSender } from './meta';
import type { WhatsAppSender } from './port';

let fake: FakeWhatsAppSender | null = null;
let override: WhatsAppSender | null = null;

/**
 * The sender WHATSAPP_PROVIDER names, read on every call (a test switches it); null with `none`, and then nothing is
 * sent on WhatsApp while push and the website work as before.
 */
export function whatsAppSender(): WhatsAppSender | null {
  if (override) return override;
  switch (env.WHATSAPP_PROVIDER) {
    case 'none':
      return null;
    case 'fake':
      fake ??= fakeWhatsAppSender();
      return fake;
    case 'meta':
      // The env schema refuses `meta` without its token.
      return metaWhatsAppSender(env.WHATSAPP_ACCESS_TOKEN ?? '');
  }
}

/** For tests: send through `sender` instead, or back to the configured one with null. */
export function useWhatsAppSender(sender: WhatsAppSender | null): void {
  override = sender;
}
