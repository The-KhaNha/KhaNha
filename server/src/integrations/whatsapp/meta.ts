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

  return {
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
