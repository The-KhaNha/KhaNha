// Local only: photos and stickers customers send (P16 PR 06, D11). Fetched from Meta by the worker, stored as a private
// upload the media worker re-encodes without metadata, shown only to that café's staff, and let go with the message.
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import type { DomainEvent } from '../../src/jobs/runner';
import { supabaseAdmin } from '../../src/utils/supabase';
import { expectError } from '../setup/helpers';
import {
  app,
  as,
  customer,
  handedOver,
  staffChat,
  log,
  numberId,
  sender,
  server,
  staffA,
  staffB,
  store,
  chatOf,
  drain,
  useChatApp,
} from './whatsappChat.harness';

useChatApp();

/** Delivers a photo or sticker through the fake, then runs every WhatsApp job it leads to (the turn, the download). */
async function sendPicture(
  key: 'a' | 'b',
  from: string,
  media: 'image' | 'sticker',
  caption?: string,
) {
  await request(server)
    .post('/api/fake-whatsapp/inbound')
    .send({ phoneNumberId: numberId[key], from, media, ...(caption && { text: caption }) })
    .expect(200);
  for (let events = await drain(); events.length > 0; events = await drain())
    for (const event of events) await runWhatsApp(event, 1);
}

const runWhatsApp = (event: DomainEvent<unknown>, attempt: number) =>
  app.whatsappHandler.handle(
    { msgId: 0, attempt, enqueuedAt: new Date().toISOString(), event },
    { log, signal: new AbortController().signal },
  );

/** The media worker's run for one upload (media.uploaded on q_media), as the worker would. */
async function processUpload(uploadId: string) {
  const { mediaHandler } = await import('../../src/jobs/media.js');
  const { data } = await supabaseAdmin
    .rpc('queue_read', { p_queue: 'q_media', p_vt_seconds: 0, p_qty: 1000, p_poll_seconds: 0 })
    .throwOnError();
  const mine = data.filter(
    (row) => (row.message as unknown as DomainEvent<unknown>).aggregateId === uploadId,
  );
  expect(mine).toHaveLength(1);
  for (const row of mine) {
    await mediaHandler.handle(
      { msgId: 0, attempt: 1, enqueuedAt: new Date().toISOString(), event: row.message as never },
      { log, signal: new AbortController().signal },
    );
    await supabaseAdmin
      .rpc('queue_delete', { p_queue: 'q_media', p_msg_id: row.msg_id })
      .throwOnError();
  }
}

const pictureOf = async (chatId: string) => {
  const { data } = await supabaseAdmin
    .from('whatsapp_messages')
    .select()
    .eq('chat_id', chatId)
    .in('kind', ['image', 'sticker'])
    .order('created_at', { ascending: false })
    .limit(1)
    .single()
    .throwOnError();
  return data;
};

const thread = (chatId: string) =>
  request(server).get(`/api/stores/${store.a}/chats/${chatId}/messages`).set(as(staffA));
const mediaUrl = (storeId: string, chatId: string, messageId: string) =>
  `/api/stores/${storeId}/chats/${chatId}/media/${messageId}`;

describe('photos from customers', () => {
  it("fetches a customer's photo, re-encodes it and serves it only to that café's staff", async () => {
    const from = sender();
    await sendPicture('a', from, 'image', 'Cold tea');
    const chat = await chatOf('a', from);
    const row = await pictureOf(chat.id);
    expect(row).toMatchObject({
      kind: 'image',
      body: 'Cold tea',
      media_status: 'STORED',
      media_id: null,
    });
    const uploadId = row.media_upload_id!;

    // Stored, not yet re-encoded: the thread says it is on its way and nothing is served.
    let res = await thread(chat.id).expect(200);
    const shown = () =>
      res.body.messages.find((m: { id: string }) => m.id === row.id) as { mediaStatus: string };
    expect(shown().mediaStatus).toBe('PENDING');
    expectError(
      await request(server)
        .get(mediaUrl(store.a, chat.id, row.id))
        .set(as(staffA)),
      404,
      'NOT_FOUND',
    );

    await processUpload(uploadId);
    res = await thread(chat.id).expect(200);
    expect(shown().mediaStatus).toBe('READY');

    const photo = await request(server)
      .get(mediaUrl(store.a, chat.id, row.id))
      .set(as(staffA))
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(photo.headers['cache-control']).toBe('private, no-store');
    expect(photo.headers['content-type']).toMatch(/^image\/webp/);
    const meta = await sharp(photo.body as Buffer).metadata();
    expect(meta.format).toBe('webp');
    expect(meta.exif).toBeUndefined();

    // Another café's staff, through their own café or this one, and a customer: never the photo.
    expectError(
      await request(server)
        .get(mediaUrl(store.b, chat.id, row.id))
        .set(as(staffB)),
      404,
      'NOT_FOUND',
    );
    const across = await request(server)
      .get(mediaUrl(store.a, chat.id, row.id))
      .set(as(staffB));
    expect([403, 404]).toContain(across.status);
    const stranger = await request(server)
      .get(mediaUrl(store.a, chat.id, row.id))
      .set(as(customer));
    expect([403, 404]).toContain(stranger.status);

    // The photo lives as long as its message: once the message is gone, the sweep may take it.
    const shownBefore = await supabaseAdmin
      .rpc('media_upload_shown', { p_upload_id: uploadId })
      .throwOnError();
    expect(shownBefore.data).toBe(true);
    await supabaseAdmin.from('whatsapp_messages').delete().eq('id', row.id).throwOnError();
    const shownAfter = await supabaseAdmin
      .rpc('media_upload_shown', { p_upload_id: uploadId })
      .throwOnError();
    expect(shownAfter.data).toBe(false);
  });

  it('keeps a sticker without a caption, its body the kind', async () => {
    const from = sender();
    await sendPicture('a', from, 'sticker');
    const row = await pictureOf((await chatOf('a', from)).id);
    expect(row).toMatchObject({ kind: 'sticker', body: 'sticker', media_status: 'STORED' });
  });

  it("never reads a photo's caption as a command: with the staff, the chat stays theirs", async () => {
    const { from, chat } = await handedOver();
    await sendPicture('a', from, 'image', 'menu');
    expect((await chatOf('a', from)).mode).toBe('STAFF');
    expect(await pictureOf(chat.id)).toMatchObject({ kind: 'image', body: 'menu' });
  });

  it('retries a photo Meta cannot give yet, and marks it failed on the last attempt', async () => {
    const from = sender();
    app.fake.answer = () => null;
    // The turn runs (and replies) first; only the download fails.
    await request(server)
      .post('/api/fake-whatsapp/inbound')
      .send({ phoneNumberId: numberId.a, from, media: 'image' })
      .expect(200);
    const media: DomainEvent<unknown>[] = [];
    for (let events = await drain(); events.length > 0; events = await drain())
      for (const event of events)
        if (event.type === 'whatsapp.media') media.push(event);
        else await runWhatsApp(event, 1);
    expect(media).toHaveLength(1);
    const outage = () =>
      new app.IntegrationError('whatsapp', 'media', true, { cause: new Error('down') });
    app.fake.answer = outage;
    try {
      await expect(runWhatsApp(media[0]!, 1)).rejects.toThrow();
      const chat = await chatOf('a', from);
      expect((await pictureOf(chat.id)).media_status).toBe('PENDING');
      await runWhatsApp(media[0]!, app.whatsappHandler.maxAttempts);
      const row = await pictureOf(chat.id);
      expect(row).toMatchObject({ media_status: 'FAILED', media_id: null, media_upload_id: null });
      const res = await thread(chat.id).expect(200);
      expect(res.body.messages.find((m: { id: string }) => m.id === row.id).mediaStatus).toBe(
        'FAILED',
      );
      expectError(
        await request(server)
          .get(mediaUrl(store.a, chat.id, row.id))
          .set(as(staffA)),
        404,
        'NOT_FOUND',
      );
    } finally {
      app.fake.answer = () => null;
    }
  });

  it('ends the wait on the last attempt whatever failed, not only a Meta refusal', async () => {
    const from = sender();
    await request(server)
      .post('/api/fake-whatsapp/inbound')
      .send({ phoneNumberId: numberId.a, from, media: 'image' })
      .expect(200);
    const media: DomainEvent<unknown>[] = [];
    for (let events = await drain(); events.length > 0; events = await drain())
      for (const event of events)
        if (event.type === 'whatsapp.media') media.push(event);
        else await runWhatsApp(event, 1);
    app.fake.answer = () => new Error('the store is down');
    try {
      await expect(runWhatsApp(media[0]!, 1)).rejects.toThrow();
      await runWhatsApp(media[0]!, app.whatsappHandler.maxAttempts);
    } finally {
      app.fake.answer = () => null;
    }
    expect((await pictureOf((await chatOf('a', from)).id)).media_status).toBe('FAILED');
  });

  it('refuses a photo Meta refuses for good at once', async () => {
    const from = sender();
    app.fake.answer = () =>
      new app.IntegrationError('whatsapp', 'media', false, { cause: new Error('gone') });
    try {
      await request(server)
        .post('/api/fake-whatsapp/inbound')
        .send({ phoneNumberId: numberId.a, from, media: 'image' })
        .expect(200);
      for (let events = await drain(); events.length > 0; events = await drain())
        for (const event of events) await runWhatsApp(event, 1).catch(() => undefined);
    } finally {
      app.fake.answer = () => null;
    }
    const row = await pictureOf((await chatOf('a', from)).id);
    expect(row.media_status).toBe('FAILED');
  });
});

describe('photos from the café', () => {
  const jpeg = () =>
    sharp({ create: { width: 8, height: 8, channels: 3, background: '#c33' } })
      .jpeg()
      .toBuffer();
  const uploads = (chatId: string) => `/api/stores/${store.a}/chats/${chatId}/photo-uploads`;
  /** Starts, sends and completes one photo for a chat as `user`; the upload id. */
  async function uploaded(chatId: string, user = staffA) {
    const bytes = await jpeg();
    const started = await request(server)
      .post(uploads(chatId))
      .set(as(user))
      .send({ contentType: 'image/jpeg', byteSize: bytes.length })
      .expect(201);
    const { uploadId } = started.body as { uploadId: string };
    await request(server)
      .put(`${uploads(chatId)}/${uploadId}/file`)
      .set(as(user))
      .set('Content-Type', 'image/jpeg')
      .send(bytes)
      .expect(204);
    await request(server)
      .post(`${uploads(chatId)}/${uploadId}/complete`)
      .set(as(user))
      .send()
      .expect(200);
    return uploadId;
  }
  const reply = (chatId: string, body: object, user = staffA) =>
    request(server)
      .post(`/api/stores/${store.a}/chats/${chatId}/messages`)
      .set(as(user))
      .send(body);

  it('sends a photo the staff uploaded, with its caption, once it is re-encoded', async () => {
    const { chat } = await handedOver();
    const uploadId = await uploaded(chat.id);
    // Not yet re-encoded: nothing is reserved or sent.
    const early = await reply(chat.id, { photoUploadId: uploadId, body: 'Your tea' });
    expectError(early, 400, 'UPLOAD_INVALID');
    await processUpload(uploadId);
    const before = app.fake.sent.length;
    const res = await reply(chat.id, { photoUploadId: uploadId, body: 'Your tea' });
    expect(res.status).toBe(201);
    expect(res.body.message).toMatchObject({
      direction: 'OUT',
      kind: 'image',
      body: 'Your tea',
      mediaStatus: 'READY',
      pending: false,
    });
    const sent = app.fake.sent.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      kind: 'image',
      to: chat.wa_id,
      image: { caption: 'Your tea' },
    });
    // The thread shows it to the staff, served as any chat photo.
    const bytes = await request(server)
      .get(mediaUrl(store.a, chat.id, res.body.message.id as string))
      .set(as(staffA));
    expect(bytes.status).toBe(200);
  });

  it('takes a photo without a caption, and never another member’s upload', async () => {
    const { chat } = await handedOver();
    const uploadId = await uploaded(chat.id);
    await processUpload(uploadId);
    // Someone else at another café cannot reach the upload; their own store's chat route refuses them first.
    const across = await reply(chat.id, { photoUploadId: uploadId }, staffB);
    expect([403, 404]).toContain(across.status);
    const res = await reply(chat.id, { photoUploadId: uploadId });
    expect(res.status).toBe(201);
    expect(res.body.message).toMatchObject({ kind: 'image', body: 'image' });
  });

  it('frees the draft when the upload to Meta fails: nothing reached the customer', async () => {
    const { chat } = await handedOver();
    const uploadId = await uploaded(chat.id);
    await processUpload(uploadId);
    const clientKey = randomUUID();
    app.fake.answer = () =>
      new app.IntegrationError('whatsapp', 'media', true, { cause: new Error('timeout') });
    try {
      const failed = await reply(chat.id, { photoUploadId: uploadId, clientKey });
      expect(failed.status).toBeGreaterThanOrEqual(500);
    } finally {
      app.fake.answer = () => null;
    }
    // Not "unconfirmed": the same draft goes out on the next try.
    const res = await reply(chat.id, { photoUploadId: uploadId, clientKey });
    expect(res.status).toBe(201);
    expect(res.body.message).toMatchObject({ kind: 'image', pending: false });
  });

  it('gives no upload slot for a chat that cannot be answered', async () => {
    const bot = sender();
    await request(server)
      .post('/api/fake-whatsapp/inbound')
      .send({ phoneNumberId: numberId.a, from: bot, text: 'hi' })
      .expect(200);
    for (let events = await drain(); events.length > 0; events = await drain())
      for (const event of events) await runWhatsApp(event, 1);
    const withBot = await chatOf('a', bot);
    const slot = (chatId: string) =>
      request(server)
        .post(uploads(chatId))
        .set(as(staffA))
        .send({ contentType: 'image/jpeg', byteSize: 100 });
    expectError(await slot(withBot.id), 409, 'CHAT_NOT_IN_INBOX');
    const { chat: closed } = await staffChat(25);
    expectError(await slot(closed.id), 409, 'CHAT_WINDOW_CLOSED');
  });

  it('refuses a reply with neither words nor a photo, and a caption past 1024', async () => {
    const { chat } = await handedOver();
    expectError(await reply(chat.id, { body: '   ' }), 400, 'VALIDATION_ERROR');
    expectError(
      await reply(chat.id, { photoUploadId: randomUUID(), body: 'x'.repeat(1025) }),
      400,
      'VALIDATION_ERROR',
    );
  });
});
