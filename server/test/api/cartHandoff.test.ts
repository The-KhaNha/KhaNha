// Local only: the cart handoff (P7-B PR 26). "Review and pay" turns the chat's cart into a one-time link; the website
// claims it once; checkout records the order it became; the order page links the chat in one tap only for the account
// whose proved phone is the number the chat wrote from. A forwarded link links nobody, and nothing proves a phone.
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { hashHandoffToken } from '../../src/services/cartHandoff.service';
import { supabaseAdmin } from '../../src/utils/supabase';
import { paidOrderRequest } from '../setup/payments';
import { expectError, type TestUser } from '../setup/helpers';
import {
  as,
  chatOf,
  customer,
  item,
  other,
  sender,
  send,
  server,
  setFlag,
  staffA,
  store,
  tap,
  useChatApp,
  words,
} from './whatsappChat.harness';

useChatApp();
afterAll(() => setFlag('whatsapp_ordering', true));

/** Two of store A's item in the chat's cart, then "Review and pay": the link's token. */
async function reviewAndPay(from: string) {
  await setFlag('whatsapp_ordering', true);
  await tap('a', from, `I:${item.a}`);
  await send('a', from, '2');
  const sent = words(await tap('a', from, 'REVIEW'));
  // After `#`, never `?`: a query string reaches the web server's access log.
  const token = /\/cart#handoff=([A-Za-z0-9_-]{32})/.exec(sent)?.[1];
  expect(token).toBeDefined();
  return token as string;
}

const claim = (token: string) => request(server).post('/api/cart-handoffs/claim').send({ token });

/** The user's profile phone, proved, as the chat's number (or another). */
const provePhone = (user: TestUser, digits: string) =>
  supabaseAdmin
    .from('profiles')
    .update({ phone: `+${digits}`, phone_verified_at: new Date().toISOString(), whatsapp_id: null })
    .eq('id', user.id)
    .throwOnError();

async function orderFrom(user: TestUser, handoffId: string) {
  const res = await paidOrderRequest(request(server))
    .set(as(user))
    .send({
      customerPhone: '9999999999',
      storeId: store.a,
      items: [{ menuItemId: item.a, quantity: 2 }],
      handoffId,
    });
  expect(res.status).toBe(201);
  return res.body.order as { id: string; total: number };
}

const linkFromOrder = (user: TestUser, orderId: string) =>
  request(server).post(`/api/orders/${orderId}/whatsapp-link`).set(as(user));

describe('the cart handoff', () => {
  it('"Review and pay" sends a link the website reads once, without a price, and only then empties the chat cart', async () => {
    const from = sender();
    const token = await reviewAndPay(from);
    // Kept until the link is opened: a reply the chat never got, or a rollback that drops the claim, loses nothing.
    expect((await chatOf('a', from)).cart).toEqual([{ itemId: item.a, quantity: 2 }]);

    const first = await claim(token);
    expect(first.status).toBe(200);
    expect((await chatOf('a', from)).cart).toEqual([]);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.body.handoff).toEqual({
      id: expect.any(String),
      store: { id: store.a, slug: expect.any(String), name: expect.any(String) },
      items: [{ itemId: item.a, quantity: 2 }],
    });
    // The chat's number stays on the server.
    expect(JSON.stringify(first.body)).not.toContain(from);

    const again = await claim(token);
    const unknown = await claim('A'.repeat(32));
    expectError(again, 404, 'NOT_FOUND');
    expectError(unknown, 404, 'NOT_FOUND');
    expect(again.body.error).toEqual(unknown.body.error);
  });

  it('an expired link is the same 404', async () => {
    const token = await reviewAndPay(sender());
    await supabaseAdmin
      .from('cart_handoffs')
      .update({
        created_at: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        expires_at: new Date(Date.now() - 3_600_000).toISOString(),
      })
      .is('read_at', null)
      .eq('store_id', store.a)
      .throwOnError();
    expectError(await claim(token), 404, 'NOT_FOUND');
  });

  it('a new link, or a change to the chat cart, retires the unopened one', async () => {
    const from = sender();
    const first = await reviewAndPay(from);
    const second = words(await tap('a', from, 'REVIEW'));
    const token = /\/cart#handoff=([A-Za-z0-9_-]{32})/.exec(second)?.[1] as string;
    expectError(await claim(first), 404, 'NOT_FOUND');

    // The item's quantity set to 1: the link no longer shows the chat's cart.
    await tap('a', from, `I:${item.a}`);
    await send('a', from, '1');
    expectError(await claim(token), 404, 'NOT_FOUND');
    expect((await chatOf('a', from)).cart).toEqual([{ itemId: item.a, quantity: 1 }]);
  });

  it('a link retired while the claim waited for the chat is refused', async () => {
    const token = await reviewAndPay(sender());
    // Retired by a turn that began after the claim's transaction: expires_at is later than the claim's start.
    const started = new Date(Date.now() - 60_000).toISOString();
    await supabaseAdmin
      .from('cart_handoffs')
      .update({ expires_at: new Date().toISOString() })
      .eq('token_hash', hashHandoffToken(token))
      .throwOnError();
    const { data } = await supabaseAdmin
      .rpc('claim_cart_handoff', { p_token_hash: hashHandoffToken(token), p_now: started })
      .throwOnError();
    expect(data).toEqual([]);
  });

  it('an empty cart makes no link', async () => {
    const from = sender();
    await setFlag('whatsapp_ordering', true);
    const sent = words(await tap('a', from, 'REVIEW'));
    expect(sent).not.toContain('handoff=');
    const { count } = await supabaseAdmin
      .from('cart_handoffs')
      .select('id', { count: 'exact', head: true })
      .eq('chat_id', (await chatOf('a', from)).id);
    expect(count).toBe(0);
  });

  it('checkout records the order and prices it from the menu, not the handoff', async () => {
    const token = await reviewAndPay(sender());
    const { handoff } = (await claim(token)).body as { handoff: { id: string } };
    const order = await orderFrom(customer, handoff.id);
    const { data: menuItem } = await supabaseAdmin
      .from('menu_items')
      .select('price_paise')
      .eq('id', item.a)
      .single()
      .throwOnError();
    // Rupees in the DTO, paise in the table.
    expect(order.total * 100).toBe(menuItem.price_paise * 2);
    const { data } = await supabaseAdmin
      .from('cart_handoffs')
      .select('order_id')
      .eq('id', handoff.id)
      .single()
      .throwOnError();
    expect(data.order_id).toBe(order.id);
  });

  it('links the chat in one tap when the proved phone is the chat number, and proves nothing', async () => {
    const from = sender();
    const token = await reviewAndPay(from);
    const { handoff } = (await claim(token)).body as { handoff: { id: string } };
    await provePhone(customer, from);
    const { data: before } = await supabaseAdmin
      .from('profiles')
      .select('phone_verified_at')
      .eq('id', customer.id)
      .single()
      .throwOnError();
    const order = await orderFrom(customer, handoff.id);

    const res = await linkFromOrder(customer, order.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ linked: true });
    const { data: after } = await supabaseAdmin
      .from('profiles')
      .select('whatsapp_id, phone_verified_at')
      .eq('id', customer.id)
      .single()
      .throwOnError();
    expect(after.whatsapp_id).toBe(from);
    expect(after.phone_verified_at).toBe(before.phone_verified_at);
    const { data: events } = await supabaseAdmin
      .from('domain_events')
      .select('type, payload')
      .eq('type', 'whatsapp.linked')
      .eq('aggregate_id', customer.id);
    expect(events?.length).toBeGreaterThan(0);
    expect(JSON.stringify(events)).not.toContain(from);
    // A repeat is the same answer.
    expect((await linkFromOrder(customer, order.id)).body).toEqual({ linked: true });
    await supabaseAdmin.from('profiles').update({ whatsapp_id: null }).eq('id', customer.id);
  });

  it('a one-tap lookup that fails still gives the link code', async () => {
    const token = await reviewAndPay(sender());
    const { handoff } = (await claim(token)).body as { handoff: { id: string } };
    const order = await orderFrom(customer, handoff.id);
    // The app's own client: the harness loads the app after vi.resetModules, so it is not this file's import.
    const { supabaseAdmin: appAdmin } = await import('../../src/utils/supabase.js');
    const real = appAdmin.rpc.bind(appAdmin);
    const spy = vi
      .spyOn(appAdmin, 'rpc')
      .mockImplementation(((fn: string, args: object) =>
        fn === 'link_whatsapp_from_order'
          ? Promise.resolve({ data: null, error: { message: 'connection reset' } })
          : real(
              fn as 'link_whatsapp_from_order',
              args as never,
            )) as unknown as typeof appAdmin.rpc);
    try {
      const res = await linkFromOrder(customer, order.id);
      expect(spy).toHaveBeenCalledWith('link_whatsapp_from_order', expect.anything());
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        linked: false,
        link: { url: expect.stringContaining('https://wa.me/'), expiresAt: expect.any(String) },
      });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('a forwarded link links nobody: another account gets a link code instead', async () => {
    const from = sender();
    const token = await reviewAndPay(from);
    const { handoff } = (await claim(token)).body as { handoff: { id: string } };
    // Proved, but another number.
    await provePhone(other, sender());
    const order = await orderFrom(other, handoff.id);

    const res = await linkFromOrder(other, order.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      linked: false,
      link: { url: expect.stringContaining('https://wa.me/'), expiresAt: expect.any(String) },
    });
    const { data } = await supabaseAdmin
      .from('profiles')
      .select('whatsapp_id')
      .eq('id', other.id)
      .single()
      .throwOnError();
    expect(data.whatsapp_id).toBeNull();
  });

  it('an unproved phone with the chat number links nothing either', async () => {
    const from = sender();
    const token = await reviewAndPay(from);
    const { handoff } = (await claim(token)).body as { handoff: { id: string } };
    await supabaseAdmin
      .from('profiles')
      .update({ phone: `+${from}`, phone_verified_at: null, whatsapp_id: null })
      .eq('id', customer.id)
      .throwOnError();
    const order = await orderFrom(customer, handoff.id);
    expect((await linkFromOrder(customer, order.id)).body.linked).toBe(false);
  });

  it("someone else's order is 404, for the store's staff too", async () => {
    const token = await reviewAndPay(sender());
    const { handoff } = (await claim(token)).body as { handoff: { id: string } };
    const order = await orderFrom(customer, handoff.id);
    expectError(await linkFromOrder(other, order.id), 404, 'NOT_FOUND');
    // Staff may view the order, but the offer is the customer's: no link code for them.
    expectError(await linkFromOrder(staffA, order.id), 404, 'NOT_FOUND');
  });

  it('turns updates back on for a chat linked before and stopped', async () => {
    const from = sender();
    const token = await reviewAndPay(from);
    const { handoff } = (await claim(token)).body as { handoff: { id: string } };
    await provePhone(customer, from);
    const order = await orderFrom(customer, handoff.id);
    expect((await linkFromOrder(customer, order.id)).body).toEqual({ linked: true });
    // STOP keeps the chat and drops the updates.
    await supabaseAdmin
      .from('profiles')
      .update({ whatsapp_opt_in_at: null })
      .eq('id', customer.id)
      .throwOnError();

    expect((await linkFromOrder(customer, order.id)).body).toEqual({ linked: true });
    const { data } = await supabaseAdmin
      .from('profiles')
      .select('whatsapp_id, whatsapp_opt_in_at')
      .eq('id', customer.id)
      .single()
      .throwOnError();
    expect(data.whatsapp_id).toBe(from);
    expect(data.whatsapp_opt_in_at).not.toBeNull();
    await supabaseAdmin.from('profiles').update({ whatsapp_id: null }).eq('id', customer.id);
  });

  it('two claims of one link at once: one cart, one 404', async () => {
    const token = await reviewAndPay(sender());
    const answers = (await Promise.all([claim(token), claim(token)])).map((res) => res.status);
    expect(answers.sort()).toEqual([200, 404]);
  });
});
