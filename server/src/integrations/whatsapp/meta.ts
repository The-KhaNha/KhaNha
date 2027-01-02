import { IntegrationError } from '../../utils/errors';
import type { TemplateMessage, WhatsAppSender } from './port';

/** The Graph API version the request shapes below were written against (Meta's docs, December 2026). */
const GRAPH_URL = 'https://graph.facebook.com/v27.0';

/** A send that has not answered by now is retried; whatsapp_sends stops a repeat only once a success is recorded, so an unknown outcome can deliver twice. */
const SEND_TIMEOUT_MS = 10 * 1000;

/**
 * Meta's codes for throttling and its own transient failures: a later try may succeed (Cloud API error codes page).
 * Code 1 is left out: Meta says to check the request, not to retry.
 */
const RETRYABLE_CODES = new Set([2, 4, 80007, 130429, 131000, 131016, 131056]);

/** A download that has not finished by now is retried (a photo is at most a few MB). */
const DOWNLOAD_TIMEOUT_MS = 30 * 1000;

/**
 * Meta's media links (`https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=…`): the token goes only to its
 * hosts, never to a URL a forged or changed answer could name.
 */
const isMetaMediaUrl = (url: string) => {
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === 'https:' && (hostname === 'fbsbx.com' || hostname.endsWith('.fbsbx.com'));
  } catch {
    return false;
  }
};

/** A body that arrived and is not JSON is no answer ({}); one cut off (a reset, the timeout) is thrown, to retry. */
const notJson = (err: unknown) => {
  if (err instanceof SyntaxError) return {};
  throw err;
};

/** Reads at most `max` bytes; more is refused before it is all read. */
async function readCapped(res: Response, max: number): Promise<Buffer | null> {
  if (Number(res.headers.get('content-length') ?? 0) > max) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

/** A business-scoped user id (`IN.1234…`) goes in `recipient`; a number in `to`. */
const addressee = (to: string) => (to.includes('.') ? { recipient: to } : { to });

/** Meta's Cloud API: `POST /<phone_number_id>/messages` with the business account's system-user token. */
export function metaWhatsAppSender(accessToken: string): WhatsAppSender {
  async function send(from: string, to: string, message: Record<string, unknown>): Promise<string> {
    let res: Response;
    try {
      res = await fetch(`${GRAPH_URL}/${encodeURIComponent(from)}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          ...addressee(to),
          ...message,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
    } catch (err) {
      // A network error or the timeout: the result is unknown, so try again.
      throw new IntegrationError('whatsapp', 'send', true, { cause: err, unknownOutcome: true });
    }
    type SendBody = { messages?: { id?: string }[]; error?: { code?: number } };
    let body: SendBody | null = null;
    try {
      body = (await res.json()) as SendBody;
    } catch (err) {
      // Headers came but the body did not (reset, timeout): the result is unknown, so try again. A body that arrived
      // and is not JSON is a SyntaxError, left to the status below.
      if (!(err instanceof SyntaxError))
        throw new IntegrationError('whatsapp', 'send', true, { cause: err, unknownOutcome: true });
    }
    const id = body?.messages?.[0]?.id;
    if (res.ok && id) return id;
    const code = body?.error?.code;
    // Only the status and Meta's code: the body may echo the recipient.
    throw new IntegrationError(
      'whatsapp',
      'send',
      res.status === 429 || res.status >= 500 || (code !== undefined && RETRYABLE_CODES.has(code)),
      { cause: new Error(`WhatsApp answered ${res.status}${code ? ` (code ${code})` : ''}`) },
    );
  }

  /** Meta's answer to a media call, as an error: retryable as a send is; never its body (it may carry the link). */
  const mediaFailure = (status: number, code?: number) =>
    new IntegrationError(
      'whatsapp',
      'media',
      status === 429 || status >= 500 || (code !== undefined && RETRYABLE_CODES.has(code)),
      { cause: new Error(`WhatsApp media answered ${status}${code ? ` (code ${code})` : ''}`) },
    );

  async function downloadMedia(mediaId: string, maxBytes: number) {
    const auth = { Authorization: `Bearer ${accessToken}` };
    let info: Response;
    let file: Response;
    let meta: {
      url?: unknown;
      mime_type?: unknown;
      file_size?: unknown;
      error?: { code?: number };
    };
    try {
      info = await fetch(`${GRAPH_URL}/${encodeURIComponent(mediaId)}`, {
        headers: auth,
        redirect: 'error',
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });
      meta = ((await info.json().catch(notJson)) ?? {}) as typeof meta;
    } catch (err) {
      throw new IntegrationError('whatsapp', 'media', true, { cause: err });
    }
    if (!info.ok) throw mediaFailure(info.status, meta.error?.code);
    const { url, mime_type: mime, file_size: size } = meta;
    if (typeof url !== 'string' || !isMetaMediaUrl(url) || typeof mime !== 'string')
      throw new IntegrationError('whatsapp', 'media', false, {
        cause: new Error('WhatsApp media: no usable link'),
      });
    if (typeof size === 'number' && size > maxBytes)
      throw new IntegrationError('whatsapp', 'media', false, {
        cause: new Error('WhatsApp media: too large'),
      });
    let bytes: Buffer | null;
    try {
      file = await fetch(url, {
        headers: auth,
        redirect: 'error',
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      if (!file.ok) throw mediaFailure(file.status);
      bytes = await readCapped(file, maxBytes);
    } catch (err) {
      if (err instanceof IntegrationError) throw err;
      throw new IntegrationError('whatsapp', 'media', true, { cause: err });
    }
    if (!bytes)
      throw new IntegrationError('whatsapp', 'media', false, {
        cause: new Error('WhatsApp media: too large'),
      });
    return { bytes, mime };
  }

  async function uploadMedia(from: string, bytes: Buffer, mime: 'image/jpeg' | 'image/png') {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mime);
    form.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), 'photo');
    let res: Response;
    let body: { id?: unknown; error?: { code?: number } };
    try {
      res = await fetch(`${GRAPH_URL}/${encodeURIComponent(from)}/media`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      });
      body = ((await res.json().catch(notJson)) ?? {}) as typeof body;
    } catch (err) {
      // Nothing is sent to the customer by an upload: a retry costs only a second upload.
      throw new IntegrationError('whatsapp', 'media', true, { cause: err });
    }
    if (res.ok && typeof body.id === 'string') return body.id;
    throw mediaFailure(res.status, body.error?.code);
  }

  return {
    downloadMedia,
    uploadMedia,
    sendImage: (from, to, mediaId, caption) =>
      send(from, to, { type: 'image', image: { id: mediaId, ...(caption && { caption }) } }),
    sendText: (from, to, text) => send(from, to, { type: 'text', text: { body: text } }),
    sendInteractive: (from, to, interactive) =>
      send(from, to, { type: 'interactive', interactive }),
    sendContact: (from, to, { name, phone }) =>
      send(from, to, {
        type: 'contacts',
        contacts: [
          { name: { formatted_name: name, first_name: name }, phones: [{ phone, type: 'WORK' }] },
        ],
      }),
    sendTemplate: (from, to, template: TemplateMessage) =>
      send(from, to, {
        type: 'template',
        template: {
          name: template.name,
          language: { code: template.language },
          components: [
            {
              type: 'body',
              parameters: template.bodyParams.map((text) => ({ type: 'text', text })),
            },
            ...(template.urlButtonSuffix === undefined
              ? []
              : [
                  {
                    type: 'button',
                    sub_type: 'url',
                    index: '0',
                    parameters: [
                      { type: 'text', text: encodeURIComponent(template.urlButtonSuffix) },
                    ],
                  },
                ]),
          ],
        },
      }),
  };
}
