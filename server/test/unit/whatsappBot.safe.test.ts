// The WhatsApp bot (domain/whatsappBot.ts) as a table of conversations: what each message gets back and where the
// chat goes next. The website link leads the greeting and is in every reply about ordering.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  botNeeds,
  botTurn,
  cafePicker,
  pickerTap,
  PICKER_PAGE,
  LIST_ITEMS_PER_MESSAGE,
  type BotChat,
  type BotFacts,
  type BotMenu,
  type BotReply,
  type BotStore,
  type BotTurn,
} from '../../src/domain/whatsappBot';

const MENU_URL = 'https://app.test/s/chai/menu';
const store = (o: Partial<BotStore> = {}): BotStore => ({
  name: 'Chai Point',
  shared: false,
  menuUrl: MENU_URL,
  isOpen: true,
  openLabel: null,
  contactPhone: '+91 98765 43210',
  supportNumber: null,
  inbox: true,
  ordering: false,
  ...o,
});
const chat = (o: Partial<BotChat> = {}): BotChat => ({ mode: 'BOT', state: {}, cart: [], ...o });
const say = (text: string) => ({ text, tapped: false });
const tap = (id: string) => ({ text: id, tapped: true });

const tea = {
  id: randomUUID(),
  name: 'Masala chai',
  price: 20,
  available: true,
  stock: null,
  needsWebsite: false,
};
const coffee = {
  id: randomUUID(),
  name: 'Filter coffee',
  price: 30,
  available: true,
  stock: 2,
  needsWebsite: false,
};
const sized = {
  id: randomUUID(),
  name: 'Cold coffee',
  price: 80,
  available: true,
  stock: null,
  needsWebsite: true,
};
const gone = {
  id: randomUUID(),
  name: 'Samosa',
  price: 15,
  available: false,
  stock: 0,
  needsWebsite: false,
};
const menu = (o: Partial<BotMenu> = {}): BotMenu => ({
  categories: [
    { name: 'Drinks', items: [tea, coffee, sized] },
    { name: 'Snacks', items: [gone] },
  ],
  maxQuantityPerItem: 5,
  maxLines: 2,
  ...o,
});
const facts = (o: Partial<BotFacts> = {}, s: Partial<BotStore> = {}): BotFacts => ({
  store: store(s),
  linked: false,
  ...o,
});

type Interactive = {
  type: string;
  body: { text: string };
  action: {
    buttons?: { reply: { id: string; title: string } }[];
    sections?: { rows: { id: string; title: string; description?: string }[] }[];
    parameters?: { display_text: string; url: string };
  };
};
const ui = (reply: BotReply | undefined) =>
  (reply?.kind === 'interactive' ? reply.interactive : null) as Interactive | null;
const buttonIds = (reply: BotReply | undefined) =>
  ui(reply)?.action.buttons?.map((b) => b.reply.id) ?? [];
const rowIds = (reply: BotReply | undefined) =>
  ui(reply)?.action.sections?.flatMap((s) => s.rows.map((r) => r.id)) ?? [];
/** Every word a turn shows: texts, bodies, rows and link URLs. */
const shown = (turn: BotTurn) =>
  turn.replies
    .map((r) =>
      r.kind === 'text'
        ? r.text
        : r.kind === 'contact'
          ? `${r.name} ${r.phone}`
          : JSON.stringify(r.interactive),
    )
    .join('\n');

describe('first contact and the greeting', () => {
  it('leads with the website: the café, its open state and one link button, then three buttons, then the list', () => {
    const turn = botTurn(chat(), say('hi'), facts());
    expect(turn.replies).toHaveLength(3);
    const [first, second, third] = turn.replies;
    expect(ui(first)?.type).toBe('cta_url');
    expect(ui(first)?.body.text).toContain('Chai Point is open');
    expect(ui(first)?.action.parameters).toEqual({
      display_text: 'Order on the website',
      url: MENU_URL,
    });
    expect(buttonIds(second)).toEqual(['CHAT', 'CALL', 'ORDERS']);
    expect(rowIds(third)).toEqual(['HELP']);
    expect(turn.chat).toEqual(chat());
  });

  it('a closed café says so with its next opening, still with the website first', () => {
    const turn = botTurn(
      chat(),
      say('hello'),
      facts({}, { isOpen: false, openLabel: 'Opens tomorrow at 9:00 AM' }),
    );
    expect(ui(turn.replies[0])?.body.text).toContain(
      'Chai Point is closed · Opens tomorrow at 9:00 AM',
    );
    expect(ui(turn.replies[0])?.action.parameters?.url).toBe(MENU_URL);
  });

  it('anything it does not understand, and "menu" at any time, start again and clear what it waited for', () => {
    for (const text of ['menu', 'what?', 'hi']) {
      const turn = botTurn(
        chat({ state: { awaiting: 'quantity', itemId: tea.id } }),
        say(text),
        facts(),
      );
      expect(ui(turn.replies[0])?.type).toBe('cta_url');
      expect(turn.chat.state).toEqual({});
    }
  });

  it('"Call" is a contact card with the café phone, and is not offered without one', () => {
    const call = botTurn(chat(), tap('CALL'), facts());
    expect(call.replies).toEqual([
      { kind: 'contact', name: 'Chai Point', phone: '+91 98765 43210' },
    ]);
    const none = facts({}, { contactPhone: null });
    expect(buttonIds(botTurn(chat(), say('hi'), none).replies[1])).not.toContain('CALL');
    expect(ui(botTurn(chat(), tap('CALL'), none).replies[0])?.type).toBe('cta_url');
  });

  it('"Help" says what the chat does and links the website', () => {
    for (const turn of [
      botTurn(chat(), tap('HELP'), facts()),
      botTurn(chat(), say('help'), facts()),
    ])
      expect(shown(turn)).toContain(MENU_URL);
  });
});

describe('"Message the café"', () => {
  it('with the inbox and the café own number: one question first', () => {
    const turn = botTurn(chat(), tap('CHAT'), facts({}, { supportNumber: '919812345678' }));
    expect(buttonIds(turn.replies[0])).toEqual(['CHAT_HERE', 'CHAT_DIRECT']);
    expect(turn.chat.mode).toBe('BOT');
  });

  it('"Message here" hands the chat to the staff and the bot stops answering it', () => {
    const turn = botTurn(chat(), tap('CHAT_HERE'), facts({}, { supportNumber: '919812345678' }));
    expect(turn.chat.mode).toBe('STAFF');
    expect(turn.effects).toEqual([{ type: 'handover', orderId: null }]);
    expect(buttonIds(turn.replies[0])).toEqual(['BACK']);
  });

  it('"Chat with the café directly" links the café own number', () => {
    const turn = botTurn(chat(), tap('CHAT_DIRECT'), facts({}, { supportNumber: '919812345678' }));
    expect(ui(turn.replies[0])?.action.parameters?.url).toBe('https://wa.me/919812345678');
    expect(turn.chat.mode).toBe('BOT');
  });

  it('the inbox alone hands over at once; the own number alone links it', () => {
    expect(botTurn(chat(), tap('CHAT'), facts()).chat.mode).toBe('STAFF');
    const own = botTurn(
      chat(),
      tap('CHAT'),
      facts({}, { inbox: false, supportNumber: '919812345678' }),
    );
    expect(own.chat.mode).toBe('BOT');
    expect(ui(own.replies[0])?.action.parameters?.url).toBe('https://wa.me/919812345678');
  });

  it('with neither it is not offered, and a forged tap only greets', () => {
    const neither = facts({}, { inbox: false });
    expect(buttonIds(botTurn(chat(), say('hi'), neither).replies[1])).toEqual(['CALL', 'ORDERS']);
    for (const id of ['CHAT', 'CHAT_HERE', 'CHAT_DIRECT']) {
      const turn = botTurn(chat(), tap(id), neither);
      expect(turn.chat.mode).toBe('BOT');
      expect(turn.effects).toEqual([]);
    }
  });

  it('while the staff have it: a text goes to the inbox unanswered; "Back to the menu" or "menu" hands back', () => {
    const staff = chat({ mode: 'STAFF' });
    const text = botTurn(staff, say('Is the dosa spicy?'), facts());
    expect(text.replies).toEqual([]);
    expect(text.effects).toEqual([{ type: 'toInbox', text: 'Is the dosa spicy?' }]);
    expect(text.chat.mode).toBe('STAFF');
    for (const back of [tap('BACK'), say('Menu')]) {
      const turn = botTurn(staff, back, facts());
      expect(turn.chat.mode).toBe('BOT');
      expect(turn.effects).toEqual([{ type: 'release' }]);
      expect(ui(turn.replies[0])?.type).toBe('cta_url');
    }
    expect(botTurn(staff, tap('ORDERS'), facts()).effects).toEqual([]);
  });
});

describe('"My orders"', () => {
  const order = (status: string) => ({
    id: randomUUID(),
    number: '12',
    status,
    url: 'https://app.test/orders/x',
  });

  it('needs the orders loaded only for that, and the order for a tap on one', () => {
    expect(botNeeds(chat(), tap('ORDERS'))).toEqual({
      orders: true,
      orderId: null,
      menu: false,
      handoff: false,
    });
    expect(botNeeds(chat(), say('Where is my order'))).toMatchObject({ orders: true });
    expect(botNeeds(chat(), tap('O:abc'))).toMatchObject({ orderId: 'abc' });
    expect(botNeeds(chat({ mode: 'STAFF' }), tap('ORDERS'))).toMatchObject({ orders: false });
    expect(botNeeds(chat(), say('hi'))).toEqual({
      orders: false,
      orderId: null,
      menu: false,
      handoff: false,
    });
  });

  it('an unlinked chat lists nothing and is offered the link', () => {
    const turn = botTurn(chat(), tap('ORDERS'), facts({ orders: [order('READY')] }));
    expect(rowIds(turn.replies[0])).toEqual([]);
    expect(shown(turn)).toContain('Get updates on WhatsApp');
  });

  it('a linked chat lists its orders here, newest first, at most nine', () => {
    const orders = Array.from({ length: 12 }, () => order('PLACED'));
    const turn = botTurn(chat(), say('my orders'), facts({ linked: true, orders }));
    expect(rowIds(turn.replies[0])).toEqual(
      orders.slice(0, LIST_ITEMS_PER_MESSAGE).map((o) => `O:${o.id}`),
    );
    expect(shown(botTurn(chat(), tap('ORDERS'), facts({ linked: true, orders: [] })))).toContain(
      'no orders at Chai Point',
    );
  });

  it("someone else's or another café's order is not found", () => {
    const turn = botTurn(chat(), tap(`O:${randomUUID()}`), facts({ linked: true, order: null }));
    expect(shown(turn)).toContain("That order wasn't found.");
  });

  it('an order shows its status and link; a collected one offers "Report a problem"', () => {
    const ready = order('READY');
    const turn = botTurn(chat(), tap(`O:${ready.id}`), facts({ linked: true, order: ready }));
    expect(ui(turn.replies[0])?.body.text).toContain('Ready for pickup');
    expect(buttonIds(turn.replies[1])).toEqual(['BACK']);
    const collected = order('COLLECTED');
    const done = botTurn(
      chat(),
      tap(`O:${collected.id}`),
      facts({ linked: true, order: collected }),
    );
    expect(buttonIds(done.replies[1])).toEqual([`R:${collected.id}`, 'BACK']);
  });

  it('"Report a problem" asks what went wrong, then opens a complaint and hands over with the order', () => {
    const collected = order('COLLECTED');
    const ask = botTurn(
      chat(),
      tap(`R:${collected.id}`),
      facts({ linked: true, order: collected }),
    );
    expect(ask.chat.state).toEqual({ awaiting: 'report', orderId: collected.id });
    const told = botTurn(ask.chat, say('The tea was cold'), facts({ linked: true }));
    expect(told.effects).toEqual([
      { type: 'report', orderId: collected.id, text: 'The tea was cold' },
      { type: 'handover', orderId: collected.id },
    ]);
    expect(told.chat).toMatchObject({ mode: 'STAFF', state: {} });
    // With the inbox off the complaint still opens; nobody takes the chat.
    const off = botTurn(
      ask.chat,
      say('The tea was cold'),
      facts({ linked: true }, { inbox: false }),
    );
    expect(off.effects).toEqual([
      { type: 'report', orderId: collected.id, text: 'The tea was cold' },
    ]);
    expect(off.chat.mode).toBe('BOT');
  });
});

describe('ordering in the chat (whatsapp_ordering)', () => {
  const on = (o: Partial<BotFacts> = {}, s: Partial<BotStore> = {}) =>
    facts({ menu: menu(), ...o }, { ordering: true, ...s });

  it('the flag off offers no "Order here", and a forged tap only greets', () => {
    const off = botTurn(chat(), say('hi'), facts());
    expect(buttonIds(off.replies[1])).toEqual(['CHAT', 'CALL', 'ORDERS']);
    expect(rowIds(off.replies[2])).toEqual(['HELP']);
    // On: "Order here" is a button (where people look), and Call moves to the list.
    const greeted = botTurn(chat(), say('hi'), on());
    expect(buttonIds(greeted.replies[1])).toEqual(['CHAT', 'SHOP', 'ORDERS']);
    expect(rowIds(greeted.replies[2])).toEqual(['CALL', 'HELP']);
    expect(rowIds(botTurn(chat(), say('hi'), on({}, { contactPhone: null })).replies[2])).toEqual([
      'HELP',
    ]);
    const forged = botTurn(chat(), tap(`I:${tea.id}`), facts({ menu: menu() }));
    expect(forged.chat.state).toEqual({});
    expect(ui(forged.replies[0])?.type).toBe('cta_url');
  });

  it('typed "menu", "order" or "food" opens the categories; with ordering off, the greeting', () => {
    for (const word of ['menu', 'Order', 'FOOD']) {
      const turn = botTurn(
        chat({ state: { awaiting: 'quantity', itemId: tea.id } }),
        say(word),
        on(),
      );
      expect(ui(turn.replies[0])?.type).toBe('list');
      expect(ui(turn.replies[0])?.body.text).toContain('Pick a category');
      expect(turn.chat.state).toEqual({});
      expect(ui(botTurn(chat(), say(word), facts()).replies[0])?.type).toBe('cta_url');
    }
    // "hi" still greets, ordering on or off.
    expect(ui(botTurn(chat(), say('hi'), on()).replies[0])?.type).toBe('cta_url');
  });

  it('needs the menu only for ordering', () => {
    expect(botNeeds(chat(), tap('SHOP')).menu).toBe(true);
    expect(botNeeds(chat(), say('Menu')).menu).toBe(true);
    expect(botNeeds(chat(), say('hi')).menu).toBe(false);
    expect(botNeeds(chat({ mode: 'STAFF' }), say('menu')).menu).toBe(false);
    expect(botNeeds(chat(), tap(`I:${tea.id}`)).menu).toBe(true);
    expect(botNeeds(chat({ state: { awaiting: 'quantity', itemId: tea.id } }), say('4')).menu).toBe(
      true,
    );
    expect(botNeeds(chat(), say('4')).menu).toBe(false);
  });

  it('browses: the categories with something to order, then a category with its prices', () => {
    const cats = botTurn(chat(), tap('SHOP'), on());
    expect(rowIds(cats.replies[0])).toEqual(['C:0:Drinks']);
    const drinks = botTurn(chat(), tap('C:0:Drinks'), on());
    expect(rowIds(drinks.replies[0])).toEqual([`I:${tea.id}`, `I:${coffee.id}`, `I:${sized.id}`]);
    expect(shown(drinks)).toContain('₹20');
    expect(shown(drinks)).toContain('options on the website');
  });

  it('nine items to a message, then a "More" row', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      ...tea,
      id: randomUUID(),
      name: `Tea ${i}`,
    }));
    const big = on({ menu: menu({ categories: [{ name: 'Teas', items: many }] }) });
    const first = rowIds(botTurn(chat(), tap('C:0:Teas'), big).replies[0]);
    expect(first).toHaveLength(LIST_ITEMS_PER_MESSAGE + 1);
    expect(first.at(-1)).toBe('C:1:Teas');
    expect(rowIds(botTurn(chat(), tap('C:1:Teas'), big).replies[0])).toHaveLength(3);
  });

  it('adds: a tap asks how many, a tap or a typed number sets it, then "Add more" or "Review and pay"', () => {
    const ask = botTurn(chat(), tap(`I:${tea.id}`), on());
    expect(buttonIds(ask.replies[0])).toEqual(['Q:1', 'Q:2', 'Q:3']);
    expect(ask.chat.state).toEqual({ awaiting: 'quantity', itemId: tea.id });
    const two = botTurn(ask.chat, tap('Q:2'), on());
    expect(two.chat).toMatchObject({ cart: [{ itemId: tea.id, quantity: 2 }], state: {} });
    expect(buttonIds(two.replies[0])).toEqual(['SHOP', 'REVIEW']);
    expect(shown(two)).toContain('2 × Masala chai');
    const typed = botTurn({ ...ask.chat, cart: two.chat.cart }, say('4'), on());
    expect(typed.chat.cart).toEqual([{ itemId: tea.id, quantity: 4 }]);
  });

  it('a quantity past the store limit or the stock left is asked again', () => {
    const ask = chat({ state: { awaiting: 'quantity', itemId: tea.id } });
    const big = botTurn(ask, say('9'), on());
    expect(big.chat).toEqual(ask);
    expect(shown(big)).toContain('from 1 to 5');
    const few = botTurn(
      chat({ state: { awaiting: 'quantity', itemId: coffee.id } }),
      say('3'),
      on(),
    );
    expect(shown(few)).toContain('Only 2 Filter coffee left');
  });

  it('an item that needs an option is answered with its own website link', () => {
    const turn = botTurn(chat(), tap(`I:${sized.id}`), on());
    expect(ui(turn.replies[0])?.action.parameters?.url).toBe(`${MENU_URL}?item=${sized.id}`);
    expect(turn.chat.state).toEqual({});
  });

  it('an item sold out between the list and the tap is refused, and the cart keeps what it had', () => {
    const cart = [{ itemId: tea.id, quantity: 1 }];
    expect(shown(botTurn(chat({ cart }), tap(`I:${gone.id}`), on()))).toContain(
      "Samosa can't be ordered",
    );
    const soldOut = menu({
      categories: [{ name: 'Drinks', items: [{ ...tea, available: false }] }],
    });
    const late = botTurn(
      chat({ cart, state: { awaiting: 'quantity', itemId: tea.id } }),
      tap('Q:2'),
      on({ menu: soldOut }),
    );
    expect(late.chat.cart).toEqual(cart);
    expect(shown(late)).toContain("can't be ordered");
  });

  it('the line limit holds: a third different item is refused, a quantity change is not', () => {
    const cart = [
      { itemId: tea.id, quantity: 1 },
      { itemId: coffee.id, quantity: 1 },
    ];
    const third = botTurn(chat({ cart }), tap(`I:${randomUUID()}`), on());
    expect(third.chat.cart).toEqual(cart);
    const full = botTurn(
      chat({ cart }),
      tap(`I:${sized.id}`),
      on({
        menu: menu({
          categories: [{ name: 'D', items: [tea, coffee, { ...sized, needsWebsite: false }] }],
        }),
      }),
    );
    expect(shown(full)).toContain('the most one order can hold');
    const change = botTurn(
      chat({ cart, state: { awaiting: 'quantity', itemId: coffee.id } }),
      say('2'),
      on(),
    );
    expect(change.chat.cart).toContainEqual({ itemId: coffee.id, quantity: 2 });
  });

  it('a typed quantity after the flag turned off greets and keeps the cart unchanged', () => {
    const asked = chat({ state: { awaiting: 'quantity', itemId: tea.id } });
    const turn = botTurn(asked, say('3'), facts({ menu: menu() }));
    expect(turn.chat.state).toEqual({});
    expect(turn.chat.cart).toEqual([]);
  });

  it('"menu" and "hi" restart at any time: no report, no message to the staff', () => {
    const reporting = chat({ state: { awaiting: 'report', orderId: randomUUID() } });
    for (const word of ['menu', 'Hi']) {
      const turn = botTurn(reporting, say(word), facts());
      expect(turn.chat.state).toEqual({});
      expect(turn.effects).toEqual([]);
    }
    const hi = botTurn(chat({ mode: 'STAFF' }), say('hi'), facts({}, { inbox: true }));
    expect(hi.chat.mode).toBe('BOT');
    expect(hi.effects).toEqual([{ type: 'release' }]);
  });

  it('"Review and pay" sends the cart to the website, without a price', () => {
    const turn = botTurn(chat({ cart: [{ itemId: tea.id, quantity: 2 }] }), tap('REVIEW'), on());
    expect(ui(turn.replies[0])?.action.parameters?.display_text).toBe('Review and pay');
    expect(shown(turn)).not.toContain('₹');
  });

  it('"Review and pay" sends a handoff link and keeps the chat cart until the website opens it', () => {
    const full = chat({ cart: [{ itemId: tea.id, quantity: 2 }] });
    expect(botNeeds(full, tap('REVIEW')).handoff).toBe(true);
    expect(botNeeds(chat(), tap('REVIEW')).handoff).toBe(false);
    const url = 'https://app.test/cart#handoff=abc';
    const handed = botTurn(full, tap('REVIEW'), { ...on(), handoffUrl: url });
    expect(ui(handed.replies[0])?.action.parameters?.url).toBe(url);
    // The claim empties it (claim_cart_handoff): a reply that never arrives loses nothing.
    expect(handed.chat.cart).toEqual(full.cart);
    expect(handed.effects).toEqual([{ type: 'handoff' }]);
    const kept = botTurn(full, tap('REVIEW'), on());
    expect(ui(kept.replies[0])?.action.parameters?.url).toBe(MENU_URL);
    expect(kept.chat.cart).toEqual(full.cart);
    expect(kept.effects).toEqual([]);
  });

  it('every reply about ordering carries the website link', () => {
    const awaiting = chat({
      state: { awaiting: 'quantity', itemId: tea.id },
      cart: [{ itemId: coffee.id, quantity: 1 }],
    });
    const turns = [
      botTurn(chat(), say('hi'), on()),
      botTurn(chat(), say('hi'), on({}, { isOpen: false, openLabel: 'Opens at 9:00 AM' })),
      botTurn(chat(), tap('SHOP'), on()),
      botTurn(chat(), tap('C:0:Drinks'), on()),
      botTurn(chat(), tap(`I:${tea.id}`), on()),
      botTurn(chat(), tap(`I:${sized.id}`), on()),
      botTurn(chat(), tap(`I:${gone.id}`), on()),
      botTurn(awaiting, tap('Q:2'), on()),
      botTurn(awaiting, say('99'), on()),
      botTurn(chat(), tap('REVIEW'), on()),
      botTurn(chat({ cart: [{ itemId: tea.id, quantity: 1 }] }), tap('REVIEW'), on()),
    ];
    for (const turn of turns) expect(shown(turn)).toContain(MENU_URL);
  });
});

describe('the shared KhaNha number (P16 PR 02)', () => {
  const shared = (o: Partial<BotFacts> = {}) => facts(o, { shared: true });

  it('offers Switch café in the greeting only on the shared number', () => {
    expect(rowIds(botTurn(chat(), say('hi'), shared()).replies[2])).toContain('SWITCH');
    expect(rowIds(botTurn(chat(), say('hi'), facts()).replies[2])).not.toContain('SWITCH');
  });

  it('switches café: asks again, and hands a staff chat back to the bot first (D5)', () => {
    expect(botTurn(chat(), tap('SWITCH'), shared())).toMatchObject({
      replies: [],
      effects: [{ type: 'switch' }],
    });
    const fromStaff = botTurn(chat({ mode: 'STAFF' }), tap('SWITCH'), shared());
    expect(fromStaff.chat.mode).toBe('BOT');
    expect(fromStaff.effects).toEqual([{ type: 'release' }, { type: 'switch' }]);
    // A forged SWITCH on a café's own number is no switch.
    expect(botTurn(chat(), tap('SWITCH'), facts()).effects).not.toContainEqual({ type: 'switch' });
  });

  it('lists the cafés a page at a time, with More until the last page', () => {
    const cafes = Array.from({ length: PICKER_PAGE + 2 }, (_, i) => ({
      id: `id-${i}`,
      name: `Café ${i}`,
      area: i === 0 ? 'North gate' : null,
    }));
    const first = rowIds(cafePicker(cafes, 0)[0]);
    expect(first).toHaveLength(PICKER_PAGE + 1);
    expect(first.at(-1)).toBe('STORES:1');
    const second = rowIds(cafePicker(cafes, 1)[0]);
    expect(second).toEqual(['STORE:id-9', 'STORE:id-10']);
    // Past the end is the last page, never an empty list.
    expect(rowIds(cafePicker(cafes, 7)[0])).toEqual(second);
    expect(cafePicker([], 0)[0]).toMatchObject({ kind: 'text' });
  });

  it('reads a picker tap as a café or a page, and nothing else', () => {
    expect(pickerTap('STORE:abc')).toEqual({ storeId: 'abc' });
    expect(pickerTap('STORES:2')).toEqual({ page: 2 });
    expect(pickerTap('STORES:x')).toBeNull();
    expect(pickerTap('CHAT')).toBeNull();
    expect(pickerTap(null)).toBeNull();
  });
});
