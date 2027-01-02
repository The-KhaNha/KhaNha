import { randomUUID } from 'node:crypto';
import type { TemplateMessage, WhatsAppSender } from './port';

export interface FakeWhatsAppSender extends WhatsAppSender {
  /** Every message it was asked to send, in order. */
  sent: {
    from: string;
    to: string;
    kind: 'text' | 'interactive' | 'template' | 'contact' | 'image';
    text?: string;
    interactive?: Record<string, unknown>;
    template?: TemplateMessage;
    contact?: { name: string; phone: string };
    /** A photo's media id (what uploadMedia answered) and caption. */
    image?: { mediaId: string; caption?: string };
  }[];
  /** How it answers: a message id unless a test says otherwise (an error to throw). */
  answer: () => Error | null;
  /** Every media id it was asked to download, in order. */
  downloads: string[];
}

/** What every download answers: a 1×1 PNG (a real picture, so the media worker's re-encode runs on it). */
export const FAKE_MEDIA_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const SENT_KEPT = 1000;

/** No account needed: records what it was asked to send and answers as told (local, CI, staging, tests). */
export function fakeWhatsAppSender(): FakeWhatsAppSender {
  const fake: FakeWhatsAppSender = {
    sent: [],
    answer: () => null,
    downloads: [],
    uploadMedia: () => {
      const failure = fake.answer();
      return failure ? Promise.reject(failure) : Promise.resolve(`media.fake.${randomUUID()}`);
    },
    sendImage: (from, to, mediaId, caption) =>
      record({ from, to, kind: 'image', image: { mediaId, caption } }),
    downloadMedia: (mediaId) => {
      const failure = fake.answer();
      if (failure) return Promise.reject(failure);
      if (fake.downloads.push(mediaId) > SENT_KEPT) fake.downloads.shift();
      return Promise.resolve({ bytes: FAKE_MEDIA_PNG, mime: 'image/png' });
    },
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
