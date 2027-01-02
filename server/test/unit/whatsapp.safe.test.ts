// The WhatsApp port's pure parts (P7-B.3a): the signature over the raw bytes, what is read from Meta's body, and
// what Meta's adapter sends (fetch stubbed).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { metaWhatsAppSender } from '../../src/integrations/whatsapp/meta';
import {
  parseInbound,
  signPayload,
  TAP_TITLE_MAX,
  verifySignature,
} from '../../src/integrations/whatsapp/port';

describe('verifySignature', () => {
  const raw = Buffer.from('{"entry":[]}');
  const secret = 'a-meta-app-secret';

  it("accepts Meta's header for these bytes and this secret only", () => {
    expect(verifySignature(raw, signPayload(raw, secret), secret)).toBe(true);
    expect(verifySignature(Buffer.from('{"entry": []}'), signPayload(raw, secret), secret)).toBe(
      false,
    );
    expect(verifySignature(raw, signPayload(raw, 'another-secret'), secret)).toBe(false);
  });

  it('refuses a missing secret, a missing header, the wrong scheme and a short digest', () => {
    const header = signPayload(raw, secret);
    expect(verifySignature(raw, header, undefined)).toBe(false);
    expect(verifySignature(raw, undefined, secret)).toBe(false);
    expect(verifySignature(raw, header.replace('sha256=', 'sha1='), secret)).toBe(false);
    expect(verifySignature(raw, header.slice(0, -2), secret)).toBe(false);
  });
});

describe('parseInbound', () => {
  const body = (messages: unknown[], field = 'messages') => ({
    entry: [
      {
        changes: [{ field, value: { metadata: { phone_number_id: '106540352242922' }, messages } }],
      },
    ],
  });

  it("keeps Meta's send time (Unix seconds) and drops one that is not a number", () => {
    const at = (timestamp: unknown) =>
      parseInbound(
        body([
          { from: '919876543210', id: 'wamid.t', type: 'text', text: { body: 'hi' }, timestamp },
        ]),
      )[0]?.sentAt;
    expect(at('1766400000')).toBe('2025-12-22T10:40:00.000Z');
    expect(at('soon')).toBeNull();
    expect(at(1766400000)).toBeNull();
  });

  it('cuts a long text on a whole code point, never inside a surrogate pair', () => {
    const text = 'a'.repeat(4095) + '😀' + 'tail';
    const [message] = parseInbound(
      body([{ from: '9198765', id: 'w', type: 'text', text: { body: text } }]),
    );
    expect(message!.text).toBe('a'.repeat(4095) + '😀');
    expect(message!.text!.isWellFormed()).toBe(true);
  });

  it("reads the message, preferring Meta's business-scoped user id to the number", () => {
    expect(
      parseInbound(
        body([
          {
            from: '919876543210',
            from_user_id: 'IN.123',
            id: 'wamid.1',
            type: 'text',
            text: { body: 'LINK AB' },
          },
          { from: '919876543211', id: 'wamid.2', type: 'image' },
        ]),
      ),
    ).toEqual([
      {
        messageId: 'wamid.1',
        phoneNumberId: '106540352242922',
        waId: 'IN.123',
        senderPhone: '919876543210',
        type: 'text',
        text: 'LINK AB',
        senderName: null,
        sentAt: null,
        title: null,
        media: null,
      },
      {
        messageId: 'wamid.2',
        phoneNumberId: '106540352242922',
        waId: '919876543211',
        senderPhone: '919876543211',
        type: 'image',
        text: null,
        senderName: null,
        sentAt: null,
        title: null,
        media: null,
      },
    ]);
  });

  it("keeps a tap's reply id as its text, its label, and the sender's WhatsApp name", () => {
    const value = {
      metadata: { phone_number_id: '106540352242922' },
      contacts: [{ profile: { name: ' Asha ' }, wa_id: '919876543210' }],
      messages: [
        {
          from: '919876543210',
          id: 'wamid.4',
          type: 'interactive',
          interactive: { type: 'list_reply', list_reply: { id: 'C:0:Drinks', title: 'Drinks' } },
        },
        {
          from: '919876543212',
          id: 'wamid.5',
          type: 'interactive',
          interactive: { button_reply: { id: 'ORDERS' } },
        },
        {
          from: '919876543213',
          id: 'wamid.6',
          type: 'interactive',
          interactive: {
            button_reply: { id: 'CHAT', title: ` ${'Message the café'.padEnd(120, '!')}` },
          },
        },
      ],
    };
    const parsed = parseInbound({ entry: [{ changes: [{ field: 'messages', value }] }] });
    expect(parsed.map((m) => [m.text, m.senderName, m.title])).toEqual([
      ['C:0:Drinks', 'Asha', 'Drinks'],
      ['ORDERS', null, null],
      // The label the history shows, trimmed and cut to what the column keeps (P16).
      ['CHAT', null, 'Message the café'.padEnd(TAP_TITLE_MAX, '!')],
    ]);
  });

  it("keeps a photo's and a sticker's media id and type, a photo's caption, and no media for other kinds", () => {
    const parsed = parseInbound(
      body([
        {
          from: '919876543210',
          id: 'wamid.p',
          type: 'image',
          image: { id: '1234567890', mime_type: 'image/jpeg', caption: 'Wrong order?' },
        },
        {
          from: '919876543210',
          id: 'wamid.s',
          type: 'sticker',
          sticker: { id: '55', mime_type: 'image/webp' },
        },
        {
          from: '919876543210',
          id: 'wamid.a',
          type: 'audio',
          audio: { id: '66', mime_type: 'audio/ogg' },
        },
        // A media id that is not Meta's shape is no media: it would become part of a URL.
        {
          from: '919876543210',
          id: 'wamid.x',
          type: 'image',
          image: { id: '../me', mime_type: 'image/jpeg' },
        },
      ]),
    );
    expect(parsed.map((m) => [m.type, m.text, m.media])).toEqual([
      ['image', 'Wrong order?', { id: '1234567890', mime: 'image/jpeg' }],
      ['sticker', null, { id: '55', mime: 'image/webp' }],
      ['audio', null, null],
      ['image', null, null],
    ]);
  });

  it('leaves out status updates, other fields, a sender with no id and anything that is not the shape', () => {
    expect(parseInbound(body([{ id: 'wamid.3', type: 'text' }]))).toEqual([]);
    expect(parseInbound(body([{ from: '91987', id: 'x', type: 'text' }], 'statuses'))).toEqual([]);
    expect(parseInbound(null)).toEqual([]);
    expect(parseInbound({ entry: 'no' })).toEqual([]);
  });
});

describe('metaWhatsAppSender', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (status: number, body: unknown) => {
    const fetch = vi.fn((_url: string, _init: RequestInit) =>
      Promise.resolve(new Response(JSON.stringify(body), { status })),
    );
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  it("sends the bot's Call as a contact card with the café phone", async () => {
    const fetch = answer(200, { messages: [{ id: 'wamid.9' }] });
    await metaWhatsAppSender('token').sendContact('111', '919876543210', {
      name: 'Chai Point',
      phone: '+919876543210',
    });
    expect(JSON.parse(fetch.mock.calls[0]![1].body as string)).toMatchObject({
      type: 'contacts',
      contacts: [
        {
          name: { formatted_name: 'Chai Point' },
          phones: [{ phone: '+919876543210', type: 'WORK' }],
        },
      ],
    });
  });

  it("sends from the café's number id, to a number in `to` and to a business-scoped id in `recipient`", async () => {
    const fetch = answer(200, { messages: [{ id: 'wamid.1' }] });
    const sender = metaWhatsAppSender('token');
    await expect(
      sender.sendTemplate('111', '919876543210', {
        name: 'order_ready',
        language: 'en',
        bodyParams: ['A12', 'Café'],
        urlButtonSuffix: 'order-id',
      }),
    ).resolves.toBe('wamid.1');
    await sender.sendText('222', 'IN.123456789', 'hi');
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toMatch(/\/111\/messages$/);
    expect(JSON.parse(init.body as string)).toEqual({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: '919876543210',
      type: 'template',
      template: {
        name: 'order_ready',
        language: { code: 'en' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'A12' },
              { type: 'text', text: 'Café' },
            ],
          },
          {
            type: 'button',
            sub_type: 'url',
            index: '0',
            parameters: [{ type: 'text', text: 'order-id' }],
          },
        ],
      },
    });
    const second = JSON.parse(fetch.mock.calls[1]![1].body as string);
    expect(second).toMatchObject({ recipient: 'IN.123456789', type: 'text', text: { body: 'hi' } });
    expect(second).not.toHaveProperty('to');
  });

  it('retries a body that dies after the 200 headers, not one that is not JSON', async () => {
    const sender = metaWhatsAppSender('token');
    const broken = new Response(
      new ReadableStream({ pull: (c) => c.error(new TypeError('terminated')) }),
      { status: 200 },
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(broken)),
    );
    // Meta may have sent it: the outcome is unknown, so a phone code keeps its claim (no second code).
    await expect(sender.sendText('1', '91', 'x')).rejects.toMatchObject({
      retryable: true,
      unknownOutcome: true,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('fetch failed'))),
    );
    await expect(sender.sendText('1', '91', 'x')).rejects.toMatchObject({ unknownOutcome: true });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('<html>', { status: 200 }))),
    );
    await expect(sender.sendText('1', '91', 'x')).rejects.toMatchObject({ retryable: false });
  });

  it('retries throttling and outages, not a refused request', async () => {
    const sender = metaWhatsAppSender('token');
    const retryable = async (status: number, code?: number) => {
      answer(status, code === undefined ? {} : { error: { code } });
      return sender.sendText('1', '91', 'x').catch((err: { retryable: boolean }) => err.retryable);
    };
    expect(await retryable(429)).toBe(true);
    expect(await retryable(503)).toBe(true);
    expect(await retryable(400, 130429)).toBe(true);
    expect(await retryable(400, 131047)).toBe(false);
    expect(await retryable(400, 132001)).toBe(false);
    expect(await retryable(400, 1)).toBe(false);
    // Meta answered, so it did not send: a definite refusal, retryable or not.
    answer(429, {});
    await expect(sender.sendText('1', '91', 'x')).rejects.toMatchObject({ unknownOutcome: false });
  });

  describe('downloadMedia', () => {
    const answers = (...steps: (() => Response)[]) => {
      const fetch = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(steps.shift()!()));
      vi.stubGlobal('fetch', fetch);
      return fetch;
    };
    const json = (status: number, body: unknown) => () =>
      new Response(JSON.stringify(body), { status });
    const link = 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1';

    it("asks Meta for the link, then fetches it with the token, and returns the bytes and Meta's type", async () => {
      const fetch = answers(
        json(200, { url: link, mime_type: 'image/jpeg', file_size: 3 }),
        () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
      );
      const file = await metaWhatsAppSender('token').downloadMedia('1234', 100);
      expect(file).toEqual({ bytes: Buffer.from([1, 2, 3]), mime: 'image/jpeg' });
      expect(fetch.mock.calls[0]![0]).toBe('https://graph.facebook.com/v27.0/1234');
      expect(fetch.mock.calls[1]![0]).toBe(link);
      expect(fetch.mock.calls[1]![1].headers).toEqual({ Authorization: 'Bearer token' });
    });

    it('never sends the token to a link outside Meta, and refuses it for good', async () => {
      const fetch = answers(json(200, { url: 'https://evil.example/x', mime_type: 'image/jpeg' }));
      await expect(metaWhatsAppSender('token').downloadMedia('1', 100)).rejects.toMatchObject({
        retryable: false,
      });
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('refuses a file over the cap, by its stated size or by what arrives', async () => {
      answers(json(200, { url: link, mime_type: 'image/jpeg', file_size: 101 }));
      await expect(metaWhatsAppSender('t').downloadMedia('1', 100)).rejects.toMatchObject({
        retryable: false,
      });
      answers(
        json(200, { url: link, mime_type: 'image/jpeg' }),
        () => new Response(new Uint8Array(101), { status: 200 }),
      );
      await expect(metaWhatsAppSender('t').downloadMedia('1', 100)).rejects.toMatchObject({
        retryable: false,
      });
    });

    it('reads a JSON null answer as no answer, retryable by its status', async () => {
      answers(json(503, null));
      await expect(metaWhatsAppSender('t').downloadMedia('1', 100)).rejects.toMatchObject({
        retryable: true,
      });
    });

    it('retries a metadata answer cut off mid-body, not only an outage', async () => {
      answers(
        () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.error(new Error('connection reset'));
              },
            }),
            { status: 200 },
          ),
      );
      await expect(metaWhatsAppSender('t').downloadMedia('1', 100)).rejects.toMatchObject({
        retryable: true,
      });
    });

    it('retries an outage or throttling, not a refused id', async () => {
      answers(json(503, {}));
      await expect(metaWhatsAppSender('t').downloadMedia('1', 100)).rejects.toMatchObject({
        retryable: true,
      });
      answers(json(400, { error: { code: 100 } }));
      await expect(metaWhatsAppSender('t').downloadMedia('1', 100)).rejects.toMatchObject({
        retryable: false,
      });
      answers(json(200, { url: link, mime_type: 'image/jpeg' }), json(429, {}));
      await expect(metaWhatsAppSender('t').downloadMedia('1', 100)).rejects.toMatchObject({
        retryable: true,
      });
    });
  });
});
