// Which number a café answers on (P16, D2) and its chat link (D3a).
import { describe, expect, it } from 'vitest';
import { answeringNumber, chatUrl, slugInMessage } from '../../src/domain/whatsappNumber';

const platform = { id: '999', number: '910000000009' };
const store = (o: Partial<Parameters<typeof answeringNumber>[0]> = {}) => ({
  whatsapp_status: 'OFF',
  whatsapp_phone_number_id: null,
  whatsapp_number: null,
  whatsapp_shared: false,
  name: 'Sakura Corner',
  slug: 'sakura-corner',
  ...o,
});
const own = {
  whatsapp_status: 'LIVE',
  whatsapp_phone_number_id: '111',
  whatsapp_number: '917411249842',
};

describe('answeringNumber', () => {
  it("is the café's own LIVE number, which wins over the shared one", () => {
    expect(answeringNumber(store({ ...own, whatsapp_shared: true }), platform)).toEqual({
      id: '111',
      number: '917411249842',
      shared: false,
    });
  });

  it('is the shared number for a café on it without a LIVE one, and none otherwise', () => {
    expect(answeringNumber(store({ whatsapp_shared: true }), platform)).toEqual({
      id: '999',
      number: '910000000009',
      shared: true,
    });
    expect(
      answeringNumber(
        store({
          whatsapp_shared: true,
          whatsapp_status: 'PENDING',
          whatsapp_phone_number_id: '111',
        }),
        platform,
      )?.shared,
    ).toBe(true);
    expect(answeringNumber(store(), platform)).toBeNull();
    expect(answeringNumber(store({ whatsapp_shared: true }), {})).toBeNull();
  });
});

describe('chatUrl', () => {
  it("opens the café's own chat as is, and the shared one with the café named", () => {
    expect(chatUrl(store(own), platform)).toBe('https://wa.me/917411249842');
    expect(chatUrl(store({ whatsapp_shared: true }), platform)).toBe(
      `https://wa.me/910000000009?text=${encodeURIComponent('Sakura Corner (sakura-corner)')}`,
    );
    expect(chatUrl(store({ whatsapp_shared: true }), { id: '999' })).toBeNull();
  });
});

describe('slugInMessage', () => {
  it('reads the slug the link typed in, in brackets at the end, and nothing else', () => {
    expect(slugInMessage('Sakura Corner (sakura-corner)')).toBe('sakura-corner');
    expect(slugInMessage('Hi (Sakura-Corner)  ')).toBe('sakura-corner');
    expect(slugInMessage('(sakura-corner) hi')).toBeNull();
    expect(slugInMessage('menu')).toBeNull();
    expect(slugInMessage(null)).toBeNull();
    expect(slugInMessage('x (../etc)')).toBeNull();
  });
});
