import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  adminStoreListQuerySchema,
  archiveBrandSchema,
  storeStatusReasonSchema,
} from '../../src/schemas/admin.schema';
import { registerSchema } from '../../src/schemas/auth.schema';
import { phoneField, requiredPhoneField } from '../../src/schemas/common';
import { quoteSchema, listOrdersQuerySchema } from '../../src/schemas/order.schema';
import { submitReviewSchema } from '../../src/schemas/review.schema';
import { createExceptionSchema } from '../../src/schemas/storeHours.schema';
import { archiveSchema, namesMatch } from '../../src/schemas/store.schema';
import { createException } from '../../src/services/storeHours.service';

const validOrder = {
  storeId: '11111111-1111-4111-8111-111111111111',
  items: [{ menuItemId: 'item-1', quantity: 1 }],
  customerPhone: '9876543210',
  note: undefined,
};

describe('registerSchema', () => {
  it('refuses a password of only spaces, and keeps spaces inside one', () => {
    const base = { name: 'Ravi Kumar', email: 'ravi@example.com', phone: '9876543210' };
    const spaces = registerSchema.safeParse({ ...base, password: '        ' });
    expect(spaces.success).toBe(false);
    expect(spaces.error?.issues[0]?.message).toBe('Password cannot be only spaces.');
    expect(registerSchema.safeParse({ ...base, password: 'open sesame' }).success).toBe(true);
  });

  // Security scan 27 December 2026, F16: the erasure placeholder's domain cannot be registered.
  it('refuses an address on the reserved .invalid domain', () => {
    const user = { name: 'Ravi Kumar', password: 'pw123456', phone: '9876543210' };
    for (const email of [
      'deleted-7d0f4b8e-3c1a-4f5e-9b2d-1a2b3c4d5e6f@deleted.invalid',
      'Someone@Deleted.INVALID ',
    ])
      expect(registerSchema.safeParse({ ...user, email }).success).toBe(false);
    expect(registerSchema.safeParse({ ...user, email: 'ravi@invalid.example' }).success).toBe(true);
  });

  const base = {
    name: 'Ann',
    email: 'ann@example.test',
    password: 'pw123456',
    phone: '9876543210',
  };

  it.each([
    ['1 char', 1, false],
    ['2 chars (min)', 2, true],
    ['60 chars (max)', 60, true],
    ['61 chars', 61, false],
  ])('name at %s -> ok=%s', (_label, length, ok) => {
    const name = 'a'.repeat(length as number);
    expect(registerSchema.safeParse({ ...base, name }).success).toBe(ok as boolean);
  });

  it.each([
    ['5 chars', 5, false],
    ['6 chars (min)', 6, true],
    ['72 chars (max)', 72, true],
    ['73 chars', 73, false],
  ])('password at %s -> ok=%s', (_label, length, ok) => {
    const password = 'a'.repeat(length as number);
    expect(registerSchema.safeParse({ ...base, password }).success).toBe(ok as boolean);
  });

  it('rejects an invalid email', () => {
    expect(registerSchema.safeParse({ ...base, email: 'not-an-email' }).success).toBe(false);
  });

  it('lowercases a mixed-case email', () => {
    const result = registerSchema.safeParse({ ...base, email: 'Ann@Example.TEST' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.email).toBe('ann@example.test');
  });

  it('trims before counting: a name with surrounding whitespace at the 60-char boundary passes', () => {
    const name = `  ${'a'.repeat(60)}  `;
    expect(registerSchema.safeParse({ ...base, name }).success).toBe(true);
  });

  it('trims the name', () => {
    const result = registerSchema.safeParse({ ...base, name: '  Ann  ' });
    expect(result.data?.name).toBe('Ann');
  });
});

describe('requiredPhoneField (sign-up, orders, PATCH /api/me)', () => {
  it.each([undefined, null, '', '   ', '\u200B', 9876543210])(
    'refuses %j, asking for a number',
    (value) => {
      const result = requiredPhoneField.safeParse(value);
      expect(result.error?.issues[0]?.message).toBe('Please enter your phone number.');
    },
  );

  it('stores the same value as the optional field', () => {
    expect(requiredPhoneField.parse('+91 98765-43210')).toBe('+919876543210');
  });
});

describe('phoneField (a store contact, a quote)', () => {
  it.each([
    ['blank -> undefined', '', true],
    ['normalises spaces/dashes/parens', '98765 43210', true],
    ['9 digits (too short)', '987654321', false],
    ['16 digits (too long)', '9876543210123456', false],
    ['letters', 'abcdefghij', false],
    ['leading + with 10 digits', '+9198765432', true],
    ['10 digits (min)', '9876543210', true],
    ['15 digits (max)', '987654321012345', true],
  ])('%s', (_label, value, ok) => {
    expect(phoneField.safeParse(value).success).toBe(ok as boolean);
  });

  it('strips separators before storing', () => {
    const result = phoneField.safeParse('987-654 (3210)');
    expect(result.success).toBe(true);
    // ...and a bare 10-digit number gets +91 (P15).
    if (result.success) expect(result.data).toBe('+919876543210');
  });

  it('keeps a number that already has its country code', () => {
    expect(phoneField.safeParse('+44 7700 900123').data).toBe('+447700900123');
    // A whole number missing its + is international; a trunk 0 before ten digits is an Indian number's.
    expect(phoneField.safeParse('919876543210').data).toBe('+919876543210');
    expect(phoneField.safeParse('09876543210').data).toBe('+919876543210');
  });
});

describe('quoteSchema', () => {
  it.each([
    ['0 lines', 0, false],
    ['30 lines', 30, true],
    ['100 lines (the hard cap; the site setting is checked by createOrder)', 100, true],
    ['101 lines', 101, false],
  ])('items of %s -> ok=%s', (_label, count, ok) => {
    const items = Array.from({ length: count as number }, (_, i) => ({
      menuItemId: `item-${i}`,
      quantity: 1,
    }));
    expect(quoteSchema.safeParse({ ...validOrder, items }).success).toBe(ok as boolean);
  });

  it.each<[string, unknown]>([
    ['quantity 0', 0],
    ['quantity 1.5 (not an integer)', 1.5],
    ['quantity "2" (string, not a number)', '2'],
  ])('%s is rejected', (_label, quantity) => {
    const result = quoteSchema.safeParse({
      ...validOrder,
      items: [{ menuItemId: 'item-1', quantity }],
    });
    expect(result.success).toBe(false);
  });

  it('merges duplicate menuItemId lines by summing quantity', () => {
    const result = quoteSchema.safeParse({
      ...validOrder,
      items: [
        { menuItemId: 'item-1', quantity: 10, expectedUnitPrice: 120 },
        { menuItemId: 'item-1', quantity: 11, expectedUnitPrice: 100 },
      ],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      // 21 > the store's cap (default 10): the merged line is what order.service later refuses. Every shown price is
      // kept, so a stale one on a duplicate line is still compared.
      expect(result.data.items).toEqual([
        {
          menuItemId: 'item-1',
          quantity: 21,
          expectedUnitPrices: [120, 100],
          modifierOptionIds: [],
        },
      ]);
      // The lines limit counts what was sent, before the merge.
      expect(result.data.lineCount).toBe(2);
    }
  });

  it('merges a line by its item and options: the same options in another order merge, others stay apart', () => {
    const [a, b] = [randomUUID(), randomUUID()];
    const result = quoteSchema.safeParse({
      ...validOrder,
      storeId: randomUUID(),
      items: [
        { menuItemId: 'item-1', quantity: 1, modifierOptionIds: [a, b] },
        { menuItemId: 'item-1', quantity: 2, modifierOptionIds: [b, a] },
        { menuItemId: 'item-1', quantity: 4, modifierOptionIds: [a] },
      ],
    });
    expect(
      result.success && result.data.items.map((l) => [l.quantity, l.modifierOptionIds.length]),
    ).toEqual([
      [3, 2],
      [4, 1],
    ]);
  });

  it.each([
    ['note at 200 chars (max)', 200, true],
    ['note at 201 chars', 201, false],
  ])('%s', (_label, length, ok) => {
    const note = 'a'.repeat(length as number);
    expect(quoteSchema.safeParse({ ...validOrder, note }).success).toBe(ok as boolean);
  });

  it.each([
    ['customerName at 60 chars (max)', 60, true],
    ['customerName at 61 chars', 61, false],
  ])('%s', (_label, length, ok) => {
    const customerName = 'a'.repeat(length as number);
    expect(quoteSchema.safeParse({ ...validOrder, customerName }).success).toBe(ok as boolean);
  });

  it('rejects wrong types outright: items as a string, quantity null', () => {
    expect(quoteSchema.safeParse({ ...validOrder, items: 'x' }).success).toBe(false);
    expect(
      quoteSchema.safeParse({
        ...validOrder,
        items: [{ menuItemId: 'item-1', quantity: null }],
      }).success,
    ).toBe(false);
  });

  it('rejects an empty body', () => {
    expect(quoteSchema.safeParse({}).success).toBe(false);
  });

  it('strips unknown keys (price, unitPrice, total) instead of rejecting them', () => {
    const result = quoteSchema.safeParse({
      ...validOrder,
      price: 1,
      unitPrice: 1,
      total: 999999,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).not.toHaveProperty('price');
      expect(result.data).not.toHaveProperty('unitPrice');
      expect(result.data).not.toHaveProperty('total');
    }
  });

  it('a NUL byte in note is validation input, not something the schema strips itself (that is validate.ts)', () => {
    // The schema alone accepts a NUL byte; stripping happens in middleware/validate.ts before safeParse.
    expect(quoteSchema.safeParse({ ...validOrder, note: 'a\u0000b' }).success).toBe(true);
  });
});

describe('listOrdersQuerySchema', () => {
  it('rejects a status outside the enum on ?status=', () => {
    expect(listOrdersQuerySchema.safeParse({ status: 'BOGUS' }).success).toBe(false);
    expect(listOrdersQuerySchema.safeParse({ status: 'READY' }).success).toBe(true);
  });

  it('?status= is optional', () => {
    expect(listOrdersQuerySchema.safeParse({}).success).toBe(true);
  });
});

// Typed text (a name, a note) is checked as the browser counts it, so the API never refuses what a form accepted and
// never stores what a form would refuse (client/src/features/auth/validation.ts mirrors these rules).
describe('typed text: characters and length', () => {
  const register = { email: 'ann@example.test', password: 'pw123456', phone: '9876543210' };
  const firstMessage = (result: { error?: { issues: { message: string }[] } }) =>
    result.error?.issues[0]?.message;

  // A lone surrogate reached place_order as JSON PostgREST could not read: a 500 after the payment ran.
  it.each([
    ['customerName', { customerName: 'x\ud800y' }],
    ['customerName (low surrogate)', { customerName: 'x\udfff' }],
    ['note', { note: 'x\ud800y' }],
  ])('refuses a lone surrogate in an order %s', (_label, fields) => {
    const result = quoteSchema.safeParse({ ...validOrder, ...fields });
    expect(result.success).toBe(false);
    expect(firstMessage(result)).toBe('Invalid characters in input.');
  });

  it.each([
    ['name', { name: 'Br\ud800ker', password: 'pw123456' }],
    ['password', { name: 'Ann', password: 'pw12\udc003456' }],
  ])('refuses a lone surrogate in a register %s (it was stored as U+FFFD)', (_label, fields) => {
    const result = registerSchema.safeParse({ ...register, ...fields });
    expect(result.success).toBe(false);
    expect(firstMessage(result)).toBe('Invalid characters in input.');
  });

  it('keeps a whole surrogate pair: an emoji is well formed', () => {
    expect(quoteSchema.safeParse({ ...validOrder, customerName: 'Ann 🍔' }).success).toBe(true);
  });

  // trim() leaves format characters, the Braille blank and the Hangul fillers, so a name of them looked filled in.
  const invisibleOnly = [
    ['zero-width spaces', '\u200b\u200b\u200b'],
    ['a Braille blank and a Hangul filler', '\u2800\u3164'],
    ['Hangul choseong/jungseong fillers and halfwidth filler', '\u115f\u1160\uffa0'],
    ['a word joiner between spaces', ' \u2060 '],
    // Marks that draw nothing on their own: they are kept at the ends (trimming U+FE0F would break "\u2764\ufe0f"), so they are
    // counted as invisible instead.
    ['emoji variation selectors and a combining grapheme joiner', '\ufe0f\u034f\ufe0e'],
    ['an ideographic variation selector', '\u{e0100}\u{e01ef}'],
    ['Khmer inherent vowels and Mongolian variation selectors', '\u17b4\u17b5\u180b\u180c\u180d'],
    ['variation selectors around spaces', '\ufe0f  \ufe0f'],
    ['tag characters', '\u{e0067}\u{e0062}\u{e007f}'],
  ];

  it.each(invisibleOnly)('refuses a register name of %s', (_label, name) => {
    const result = registerSchema.safeParse({ ...register, name });
    expect(result.success).toBe(false);
    expect(firstMessage(result)).toBe('Name must be at least 2 characters.');
  });

  it.each(invisibleOnly)(
    'treats an order customerName of %s as not sent',
    (_label, customerName) => {
      const result = quoteSchema.safeParse({
        ...validOrder,
        customerName,
        note: customerName,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.customerName).toBeUndefined();
        expect(result.data.note).toBeUndefined();
      }
    },
  );

  it('counts only visible characters toward the minimum: one letter and a zero-width space is too short', () => {
    expect(registerSchema.safeParse({ ...register, name: 'A\u200b' }).success).toBe(false);
    expect(registerSchema.safeParse({ ...register, name: 'A\ufe0f' }).success).toBe(false);
  });

  // A subdivision flag ends in tag characters (\p{Cf}) and a red heart in a variation selector: neither is padding.
  it.each([
    ['a Scotland flag', 'Ann \ud83c\udff4\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}'],
    ['a red heart', 'Ann \u2764\ufe0f'],
    ['a keycap', 'Table 1\ufe0f\u20e3'],
  ])('keeps %s at the end of a name or note intact', (_label, text) => {
    const registered = registerSchema.safeParse({ ...register, name: text });
    expect(registered.success && registered.data.name).toBe(text);
    const ordered = quoteSchema.safeParse({ ...validOrder, customerName: text, note: text });
    expect(ordered.success && [ordered.data.customerName, ordered.data.note]).toEqual([text, text]);
  });

  it('trims invisibles at the ends but keeps a joiner inside a name or an emoji sequence', () => {
    const family = '👨\u200d👩\u200d👧';
    const result = registerSchema.safeParse({ ...register, name: `\u200b Ann ${family}\u200b ` });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.name).toBe(`Ann ${family}`);
    // A zero-width non-joiner shapes Indic and Persian script: it stays where it was typed.
    const zwnj = registerSchema.safeParse({ ...register, name: 'ক\u200cষ' });
    expect(zwnj.success && zwnj.data.name).toBe('ক\u200cষ');
  });

  // zod's max() counts code points; the form's maxLength counts UTF-16 units, so 31 burgers (62 units) got through.
  it.each([
    ['customerName of 30 emoji (60 units)', { customerName: '🍔'.repeat(30) }, true],
    ['customerName of 31 emoji (62 units)', { customerName: '🍔'.repeat(31) }, false],
    ['note of 100 emoji (200 units)', { note: '🍔'.repeat(100) }, true],
    ['note of 101 emoji (202 units)', { note: '🍔'.repeat(101) }, false],
  ])('limits an order %s by UTF-16 units -> ok=%s', (_label, fields, ok) => {
    expect(quoteSchema.safeParse({ ...validOrder, ...fields }).success).toBe(ok);
  });

  it.each([
    ['30 emoji (60 units)', '🍔'.repeat(30), true],
    ['31 emoji (62 units)', '🍔'.repeat(31), false],
    ['one emoji (2 units, the minimum)', '🍔', true],
  ])('limits a register name of %s by UTF-16 units -> ok=%s', (_label, name, ok) => {
    expect(registerSchema.safeParse({ ...register, name }).success).toBe(ok);
  });
});

// /break (23 Dec): an exception accepted any span, 2027 to 9999. A closure is a holiday or a term break.
describe('createExceptionSchema bounds', () => {
  const day = (offset: number) =>
    new Date(Date.now() + offset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const closed = (startsOn: string, endsOn: string) =>
    createExceptionSchema.safeParse({ startsOn, endsOn, kind: 'CLOSED', label: 'Term break' });

  it('takes a closure of up to 366 days that ends within two years', () => {
    expect(closed(day(10), day(10)).success).toBe(true);
    expect(closed(day(10), day(10 + 365)).success).toBe(true);
    expect(closed(day(700), day(730)).success).toBe(true);
  });

  it('refuses one longer than 366 days', () => {
    expect(closed(day(10), day(10 + 366)).error?.issues[0]?.message).toBe(
      'An exception lasts at most 366 days.',
    );
    expect(closed('2027-01-01', '9999-12-31').success).toBe(false);
  });

  // Refused before any query. The horizon counts from the store's today, not the server's UTC date.
  it("refuses one ending more than 730 days after the store's today", async () => {
    const input = { startsOn: '2002-01-01', endsOn: '2002-01-01', label: 'Term break' };
    await expect(
      createException(
        'store-1',
        '2000-01-01',
        { ...input, kind: 'CLOSED' },
        {
          actor: { type: 'USER', id: 'user-1', role: 'CUSTOMER' },
          requestId: 'req-1',
        },
      ),
    ).rejects.toThrow('An exception ends at most 730 days from today.');
  });
});

describe('submitReviewSchema', () => {
  const id = 'abcdefab-1111-4111-8111-abcdefabcdef';
  const rated = (...ids: string[]) => ({
    rating: 5,
    items: ids.map((orderItemId) => ({ orderItemId, liked: true })),
  });

  it('counts one dish written in two cases as the same dish, and takes an upper-case id', () => {
    expect(submitReviewSchema.safeParse(rated(id, id.toUpperCase())).success).toBe(false);
    expect(submitReviewSchema.safeParse(rated(id.toUpperCase())).success).toBe(true);
  });
});

describe('storeStatusReasonSchema (POST /api/admin/stores/:storeId/suspend, /restore, /archive)', () => {
  it('trims the reason and takes 1 to 200 characters', () => {
    expect(storeStatusReasonSchema.parse({ reason: '  Health inspection ' })).toEqual({
      reason: 'Health inspection',
    });
    expect(storeStatusReasonSchema.safeParse({ reason: 'x'.repeat(200) }).success).toBe(true);
  });

  it('refuses a missing, blank or too long reason, and an extra key', () => {
    for (const body of [{}, { reason: '   ' }, { reason: '\u200b' }, { reason: 'x'.repeat(201) }])
      expect(storeStatusReasonSchema.safeParse(body).success).toBe(false);
    expect(storeStatusReasonSchema.safeParse({ reason: 'ok', status: 'ACTIVE' }).success).toBe(
      false,
    );
  });

  it('refuses a reason of only silent marks, and keeps one inside real text', () => {
    for (const reason of ['\u034f', '\ufe0f'])
      expect(storeStatusReasonSchema.safeParse({ reason }).success).toBe(false);
    for (const reason of ['Health\u034f inspection', 'Closed \u2764\ufe0f'])
      expect(storeStatusReasonSchema.parse({ reason })).toEqual({ reason });
  });
});

describe('adminStoreListQuerySchema', () => {
  it('takes a known status and a whole cursor from the query string', () => {
    expect(adminStoreListQuerySchema.parse({ status: 'SUSPENDED', cursor: '50' })).toEqual({
      status: 'SUSPENDED',
      cursor: 50,
    });
    expect(adminStoreListQuerySchema.parse({})).toEqual({});
  });

  it('refuses an unknown status and a negative or fractional cursor', () => {
    for (const query of [{ status: 'OPEN' }, { cursor: '-1' }, { cursor: '1.5' }])
      expect(adminStoreListQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('archiveSchema (POST /api/stores/:storeId/archive, /api/brands/:brandId/archive)', () => {
  it('takes the typed name, trimmed, and an optional 6-digit code', () => {
    expect(archiveSchema.parse({ confirmName: '  North Cafe ' })).toEqual({
      confirmName: 'North Cafe',
    });
    expect(archiveSchema.parse({ confirmName: 'North Cafe', code: '123456' })).toEqual({
      confirmName: 'North Cafe',
      code: '123456',
    });
  });

  it('refuses a missing, blank or too long name, a code that is not 6 digits, and an extra key', () => {
    for (const body of [
      {},
      { confirmName: '   ' },
      { confirmName: '\u200b' },
      { confirmName: 'x'.repeat(81) },
      { confirmName: 'North Cafe', code: '12345' },
      { confirmName: 'North Cafe', code: '12345a' },
      { confirmName: 'North Cafe', reason: 'extra' },
    ])
      expect(archiveSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
  });
});

describe('archiveBrandSchema (POST /api/admin/brands/:brandId/archive)', () => {
  it('needs the typed name and a reason', () => {
    expect(
      archiveBrandSchema.parse({ confirmName: ' Chai Co ', reason: ' Never opened ' }),
    ).toEqual({ confirmName: 'Chai Co', reason: 'Never opened' });
    expect(archiveBrandSchema.safeParse({ confirmName: 'Chai Co' }).success).toBe(false);
    expect(archiveBrandSchema.safeParse({ reason: 'Never opened' }).success).toBe(false);
  });
});

describe('namesMatch (the typed confirmation of a delete)', () => {
  it('ignores case and blanks around the name, and nothing else', () => {
    expect(namesMatch('  north CAFE ', 'North Cafe')).toBe(true);
    expect(namesMatch('North Cafe', ' North Cafe\u00a0')).toBe(true);
    expect(namesMatch('North  Cafe', 'North Cafe')).toBe(false);
    expect(namesMatch('North Caf', 'North Cafe')).toBe(false);
    expect(namesMatch('', 'North Cafe')).toBe(false);
  });
});
