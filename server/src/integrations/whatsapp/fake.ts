import { randomUUID } from 'node:crypto';
import type { TemplateMessage, WhatsAppSender } from './port';

export interface FakeWhatsAppSender extends WhatsAppSender {
  /** Every message it was asked to send, in order. */
  sent: {
    from: string;
    to: string;
    kind: 'text' | 'interactive' | 'template' | 'contact';
    text?: string;
    interactive?: Record<string, unknown>;
    template?: TemplateMessage;
    contact?: { name: string; phone: string };
  }[];
  /** How it answers: a message id unless a test says otherwise (an error to throw). */
  answer: () => Error | null;
}

const SENT_KEPT = 1000;

/** No account needed: records what it was asked to send and answers as told (local, CI, staging, tests). */
export function fakeWhatsAppSender(): FakeWhatsAppSender {
  const fake: FakeWhatsAppSender = {
    sent: [],
    answer: () => null,
    sendText: (from, to, text) => record({ from, to, kind: 'text', text }),
    sendInteractive: (from, to, interactive) =>
      record({ from, to, kind: 'interactive', interactive }),
    sendTemplate: (from, to, template) => record({ from, to, kind: 'template', template }),
    sendContact: (from, to, contact) => record({ from, to, kind: 'contact', contact }),
  };
  function record(message: FakeWhatsAppSender['sent'][number]): Promise<string> {
    const failure = fake.answer();
    if (failure) return Promise.reject(failure);
    // Staging's worker runs the fake for weeks: keep the latest only.
    if (fake.sent.push(message) > SENT_KEPT) fake.sent.shift();
    return Promise.resolve(`wamid.fake.${randomUUID()}`);
  }
  return fake;
}
