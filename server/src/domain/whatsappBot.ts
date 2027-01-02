// The WhatsApp bot (P7-B.3b/3c, docs/ARCHITECTURE.md "WhatsApp"): a pure function from the chat, one inbound message
// and what the store and the linked profile look like, to the replies and the chat's next state. The website comes
// first and keeps coming back (the user, 15 December 2026): the greeting leads with it and every reply about ordering
// carries its link. English first (D13). Nothing a customer sends is trusted: a tap's id can be forged, so every id is
// looked up in what the caller loaded for this store and this profile.

/** Rows in one list message before a "More" row (Meta allows ten): a platform constant. */
export const LIST_ITEMS_PER_MESSAGE = 9;
/** Quantities offered as buttons; a bigger one is typed, up to the store's max_quantity_per_item. */
const QUICK_QUANTITIES = [1, 2, 3];
/** Meta's limits: a reply button's title, a list row's title and description, a URL button's text. */
const BUTTON_TITLE_MAX = 20;
/** How long a "Review and pay" link opens its cart (cart_handoffs.expires_at): a platform constant. */
export const CART_HANDOFF_MINUTES = 30;
const ROW_TITLE_MAX = 24;
const ROW_DESCRIPTION_MAX = 72;
/** Kept in a reply id, so one stays under Meta's 200 characters. */
const CATEGORY_ID_MAX = 150;

export type ChatMode = 'BOT' | 'STAFF';
export type BotState =
  | { awaiting?: undefined }
  | { awaiting: 'quantity'; itemId: string }
  | { awaiting: 'report'; orderId: string };
export interface CartLine {
  itemId: string;
  quantity: number;
}
export interface BotChat {
  mode: ChatMode;
  state: BotState;
  cart: CartLine[];
}
export interface BotInbound {
  /** What the customer typed, or the id of the button or row they tapped. */
  text: string | null;
  tapped: boolean;
}
export interface BotStore {
  name: string;
  /** The store's page on the website. */
  menuUrl: string;
  isOpen: boolean;
  /** "Closed · opens tomorrow at 9:00 AM": the open state's label, when it has one. */
  openLabel: string | null;
  contactPhone: string | null;
  /** The café's own number (stores.support_whatsapp_number), digits only. */
  supportNumber: string | null;
  inbox: boolean;
  /** The `whatsapp_ordering` flag for this store. */
  ordering: boolean;
  /** Answering on the platform's shared KhaNha number (P16): the customer may switch to another café. */
  shared: boolean;
}
export interface BotOrder {
  id: string;
  number: string;
  status: string;
  url: string;
}
export interface BotMenuItem {
  id: string;
  name: string;
  /** Whole rupees, as the menu shows it. */
  price: number;
  available: boolean;
  /** Units left when tracked; null when not. */
  stock: number | null;
  /** A required option group: chosen on the website. */
  needsWebsite: boolean;
}
export interface BotMenu {
  categories: { name: string; items: BotMenuItem[] }[];
  maxQuantityPerItem: number;
  maxLines: number;
}
export interface BotFacts {
  store: BotStore;
  /** The chat is linked to an account (profiles.whatsapp_id). */
  linked: boolean;
  /** This café's orders of the linked profile, newest first, when the turn needed them. */
  orders?: BotOrder[];
  /** The order a tap named, when it is the linked profile's at this café; null when not. */
  order?: BotOrder | null;
  menu?: BotMenu;
  /** "Review and pay": the one-time link to the website's cart the caller made for this turn (botNeeds.handoff). */
  handoffUrl?: string;
}
export type BotReply =
  | { kind: 'text'; text: string }
  | { kind: 'interactive'; interactive: Record<string, unknown> }
  | { kind: 'contact'; name: string; phone: string };
export type BotEffect =
  | { type: 'handover'; orderId: string | null }
  | { type: 'release' }
  /** The customer's message while the staff have the chat: kept for the inbox. */
  | { type: 'toInbox'; text: string }
  | { type: 'report'; orderId: string; text: string }
  /** The cart became the handoff behind facts.handoffUrl: the caller saves it in the same commit. */
  | { type: 'handoff' }
  /** On the shared number: forget this café for the customer and ask which café (the caller, after the commit). */
  | { type: 'switch' };
export interface BotTurn {
  replies: BotReply[];
  chat: BotChat;
  effects: BotEffect[];
}
/** What the caller must load before botTurn, for this message. */
export interface BotNeeds {
  orders: boolean;
  orderId: string | null;
  menu: boolean;
  /** "Review and pay": the caller makes a handoff link (facts.handoffUrl) for the turn. */
  handoff: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDERS_WORDS = new Set([
  'my orders',
  'orders',
  'where is my order',
  'where is my order?',
  'order status',
]);
/** Typed words that open the food menu when ordering in the chat is on (else the greeting): what people type first. */
const MENU_WORDS = new Set(['menu', 'order', 'food']);
const WEBSITE_NOTE = 'Photos, options and pre-orders are on the website';
const STATUS_WORDS: Record<string, string> = {
  PLACED: 'Placed: waiting for the café to start it',
  PREPARING: 'Being prepared',
  READY: 'Ready for pickup',
  COLLECTED: 'Collected',
  CANCELLED: 'Cancelled',
  REJECTED: 'Not accepted by the café',
};

const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;
const text = (body: string): BotReply => ({ kind: 'text', text: body });
const linkButton = (body: string, label: string, url: string): BotReply => ({
  kind: 'interactive',
  interactive: {
    type: 'cta_url',
    body: { text: body },
    action: { name: 'cta_url', parameters: { display_text: cut(label, BUTTON_TITLE_MAX), url } },
  },
});
const buttons = (body: string, choices: [id: string, title: string][]): BotReply => ({
  kind: 'interactive',
  interactive: {
    type: 'button',
    body: { text: body },
    action: {
      buttons: choices.map(([id, title]) => ({
        type: 'reply',
        reply: { id, title: cut(title, BUTTON_TITLE_MAX) },
      })),
    },
  },
});
const list = (
  body: string,
  button: string,
  rows: { id: string; title: string; description?: string }[],
): BotReply => ({
  kind: 'interactive',
  interactive: {
    type: 'list',
    body: { text: body },
    action: {
      button: cut(button, BUTTON_TITLE_MAX),
      sections: [
        {
          title: cut(button, ROW_TITLE_MAX),
          rows: rows.map((row) => ({
            id: row.id,
            title: cut(row.title, ROW_TITLE_MAX),
            ...(row.description && { description: cut(row.description, ROW_DESCRIPTION_MAX) }),
          })),
        },
      ],
    },
  },
});
const itemUrl = (store: BotStore, itemId: string) =>
  `${store.menuUrl}?item=${encodeURIComponent(itemId)}`;
const websiteLine = (store: BotStore) => `${WEBSITE_NOTE}: ${store.menuUrl}`;

/** What botTurn will read for this message: the caller loads only that. */
export function botNeeds(chat: BotChat, inbound: BotInbound): BotNeeds {
  const said = normalise(inbound.text);
  const tap = inbound.tapped ? (inbound.text ?? '') : '';
  const none: BotNeeds = { orders: false, orderId: null, menu: false, handoff: false };
  if (chat.mode === 'STAFF') return none;
  if (tap === 'ORDERS' || (!inbound.tapped && ORDERS_WORDS.has(said)))
    return { ...none, orders: true };
  const named = /^[OR]:(.+)$/.exec(tap)?.[1];
  if (named) return { ...none, orderId: named };
  const ordering =
    tap === 'SHOP' ||
    tap === 'REVIEW' ||
    /^[CKIQ]:/.test(tap) ||
    (chat.state.awaiting === 'quantity' && !inbound.tapped && /^\d+$/.test(said)) ||
    (!inbound.tapped && MENU_WORDS.has(said));
  return { ...none, menu: ordering, handoff: tap === 'REVIEW' && chat.cart.length > 0 };
}

/** One inbound message's answer. */
export function botTurn(chat: BotChat, inbound: BotInbound, facts: BotFacts): BotTurn {
  const said = normalise(inbound.text);
  const tap = inbound.tapped ? (inbound.text ?? '') : null;
  // The shared number's "Switch café": the staff's chat goes back to the bot (one thread, one café at a time; D5).
  if (tap === 'SWITCH' && facts.store.shared)
    return {
      replies: [],
      chat: { ...chat, mode: 'BOT', state: {} },
      effects:
        chat.mode === 'STAFF' ? [{ type: 'release' }, { type: 'switch' }] : [{ type: 'switch' }],
    };
  const { store } = facts;
  const turn = (replies: BotReply[], next: Partial<BotChat> = {}, effects: BotEffect[] = []) => ({
    replies,
    chat: { ...chat, ...next },
    effects,
  });
  const home = (next: Partial<BotChat> = {}, effects: BotEffect[] = []) =>
    turn(greeting(facts), { state: {}, ...next }, effects);

  // "menu" (or "order", "food") and "hi" start over at any time: never a report or a message to the staff.
  const restart = !tap && (MENU_WORDS.has(said) || said === 'hi');
  // What people type for the food: the categories when ordering here is on, else the greeting.
  const shop = () =>
    facts.menu && store.ordering ? turn([categories(facts.menu, store, 0)], { state: {} }) : home();

  if (chat.mode === 'STAFF') {
    // The café turned its inbox off: no one reads it now, so the bot has the chat again.
    if (!store.inbox || tap === 'BACK' || restart)
      return home({ mode: 'BOT' }, [{ type: 'release' }]);
    // A tap on an old button while a person has the chat says nothing to them; its id is no message.
    if (tap || !inbound.text?.trim()) return turn([]);
    return turn([], {}, [{ type: 'toInbox', text: inbound.text }]);
  }

  if (restart) return MENU_WORDS.has(said) ? shop() : home();

  // A typed answer the bot asked for.
  if (!tap && chat.state.awaiting === 'quantity' && /^\d+$/.test(said))
    return !store.ordering || !facts.menu
      ? home()
      : addToCart(chat, Number(said), chat.state.itemId, facts);
  if (!tap && chat.state.awaiting === 'report' && inbound.text?.trim()) {
    const orderId = chat.state.orderId;
    const effects: BotEffect[] = [{ type: 'report', orderId, text: inbound.text.trim() }];
    if (!store.inbox)
      return turn(
        [text(`Thanks. ${store.name} has your report and will answer you in the app.`)],
        { state: {} },
        effects,
      );
    effects.push({ type: 'handover', orderId });
    return turn([handedOver(store)], { state: {}, mode: 'STAFF' }, effects);
  }

  if (!tap) {
    if (ORDERS_WORDS.has(said)) return turn(myOrders(facts), { state: {} });
    if (said === 'help') return turn([help(store)], { state: {} });
    return home();
  }

  switch (tap) {
    case 'ORDERS':
      return turn(myOrders(facts), { state: {} });
    case 'HELP':
      return turn([help(store)], { state: {} });
    case 'CALL':
      return store.contactPhone
        ? turn([{ kind: 'contact', name: store.name, phone: store.contactPhone }], { state: {} })
        : home();
    case 'CHAT':
      if (store.inbox && store.supportNumber)
        return turn(
          [
            buttons(`How would you like to talk to ${store.name}?`, [
              ['CHAT_HERE', 'Message here'],
              ['CHAT_DIRECT', 'Chat with the café'],
            ]),
          ],
          { state: {} },
        );
      if (store.inbox) return handover(null);
      if (store.supportNumber) return turn([direct(store)], { state: {} });
      return home();
    case 'CHAT_HERE':
      return store.inbox ? handover(null) : home();
    case 'CHAT_DIRECT':
      return store.supportNumber ? turn([direct(store)], { state: {} }) : home();
    case 'SHOP':
      return shop();
    case 'REVIEW':
      if (!store.ordering) return home();
      // The cart stays in the chat until the website opens the link (claim_cart_handoff empties it): a reply that
      // never arrives, or a link that is never opened, loses nothing.
      return facts.handoffUrl && chat.cart.length > 0
        ? turn(review(chat, facts), { state: {} }, [{ type: 'handoff' }])
        : turn(review(chat, facts), { state: {} });
    default:
      break;
  }

  const [kind, ...rest] = tap.split(':');
  const arg = rest.join(':');
  if ((kind === 'O' || kind === 'R') && facts.order === null)
    return turn([text("That order wasn't found."), ...greetingButtons(facts)], { state: {} });
  if (kind === 'O' && facts.order) return turn(orderDetail(facts.order, store), { state: {} });
  if (kind === 'R' && facts.order) {
    return turn(
      [
        text(
          `What went wrong with order #${facts.order.number}? Tell us in one message and ${store.name} will look into it.`,
        ),
      ],
      { state: { awaiting: 'report', orderId: facts.order.id } },
    );
  }
  if (!store.ordering || !facts.menu) return home();
  const menu = facts.menu;
  if (kind === 'K' && /^\d+$/.test(arg))
    return turn([categories(menu, store, Number(arg))], { state: {} });
  if (kind === 'C') {
    const [page, ...name] = arg.split(':');
    if (page && /^\d+$/.test(page)) return turn([items(menu, store, name.join(':'), Number(page))]);
  }
  if (kind === 'I') return askQuantity(chat, arg, facts);
  if (kind === 'Q' && /^\d+$/.test(arg) && chat.state.awaiting === 'quantity')
    return addToCart(chat, Number(arg), chat.state.itemId, facts);
  return home();

  function handover(orderId: string | null): BotTurn {
    return turn([handedOver(store)], { state: {}, mode: 'STAFF' }, [{ type: 'handover', orderId }]);
  }
}

function normalise(said: string | null): string {
  return (said ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/** The greeting: the website first (a link button), then the three reply buttons, then the list under them. */
function greeting(facts: BotFacts): BotReply[] {
  const { store } = facts;
  const state = store.isOpen
    ? `${store.name} is open${store.openLabel ? ` · ${store.openLabel}` : ''}.`
    : `${store.name} is closed${store.openLabel ? ` · ${store.openLabel}` : ''}.`;
  return [
    linkButton(
      `${state} Order on the website: see the menu with photos, choose options and pay.`,
      'Order on the website',
      store.menuUrl,
    ),
    ...greetingButtons(facts),
  ];
}

function greetingButtons(facts: BotFacts): BotReply[] {
  const { store } = facts;
  const choices: [string, string][] = [];
  if (store.inbox || store.supportNumber) choices.push(['CHAT', 'Message the café']);
  // WhatsApp allows three buttons: ordering here takes Call's place, and Call moves to the list.
  if (store.ordering) choices.push(['SHOP', 'Order here']);
  else if (store.contactPhone) choices.push(['CALL', 'Call']);
  choices.push(['ORDERS', 'My orders']);
  const rows = [
    ...(store.ordering && store.contactPhone
      ? [{ id: 'CALL', title: 'Call the café', description: "The café's phone number" }]
      : []),
    { id: 'HELP', title: 'Help', description: 'What this chat can do' },
    ...(store.shared
      ? [{ id: 'SWITCH', title: 'Switch café', description: 'Talk to another café on KhaNha' }]
      : []),
  ];
  return [
    buttons('Or choose here:', choices),
    list(`More from ${store.name}. ${websiteLine(store)}`, 'More', rows),
  ];
}

function help(store: BotStore): BotReply {
  return linkButton(
    [
      `This chat is ${store.name}'s.`,
      'Send "menu" at any time to start again, or "my orders" to see your orders here.',
      'Send STOP to turn order updates off.',
      `Ordering, payment and everything else is on the website: ${store.menuUrl}`,
    ].join('\n'),
    'Order on the website',
    store.menuUrl,
  );
}

function direct(store: BotStore): BotReply {
  return linkButton(
    `Chat with ${store.name} directly on their own WhatsApp number.`,
    'Chat with the café',
    `https://wa.me/${store.supportNumber}`,
  );
}

function handedOver(store: BotStore): BotReply {
  return buttons(
    `You're through to ${store.name}. Write your message here and someone will answer. Tap "Back to the menu" to return to the bot.`,
    [['BACK', 'Back to the menu']],
  );
}

function myOrders(facts: BotFacts): BotReply[] {
  const { store } = facts;
  if (!facts.linked)
    return [
      linkButton(
        `This chat isn't linked to an account yet. Open your order on the website and tap "Get updates on WhatsApp", then ask again. Or order on the website: ${store.menuUrl}`,
        'Order on the website',
        store.menuUrl,
      ),
    ];
  const orders = (facts.orders ?? []).slice(0, LIST_ITEMS_PER_MESSAGE);
  if (orders.length === 0)
    return [
      linkButton(`You have no orders at ${store.name} yet.`, 'Order on the website', store.menuUrl),
    ];
  return [
    list(
      `Your orders at ${store.name}, newest first.`,
      'My orders',
      orders.map((order) => ({
        id: `O:${order.id}`,
        title: `Order #${order.number}`,
        description: STATUS_WORDS[order.status] ?? order.status,
      })),
    ),
  ];
}

function orderDetail(order: BotOrder, store: BotStore): BotReply[] {
  const status = STATUS_WORDS[order.status] ?? order.status;
  const choices: [string, string][] = [];
  // A complaint is about a collected order (complaint_window_hours runs from collection).
  if (order.status === 'COLLECTED') choices.push([`R:${order.id}`, 'Report a problem']);
  choices.push(['BACK', 'Back to the menu']);
  return [
    linkButton(`Order #${order.number} at ${store.name}: ${status}.`, 'View order', order.url),
    buttons('Anything else?', choices),
  ];
}

// --- Ordering in the chat (P7-B.3c) ---------------------------------------------------------------------------------

const orderable = (category: BotMenu['categories'][number]) =>
  category.items.filter((item) => item.available);

/** The categories with something to order, nine to a message with a "More" row. */
function categories(menu: BotMenu, store: BotStore, page: number): BotReply {
  const shown = menu.categories.filter((c) => orderable(c).length > 0);
  const slice = shown.slice(page * LIST_ITEMS_PER_MESSAGE, (page + 1) * LIST_ITEMS_PER_MESSAGE);
  const rows = slice.map((c) => ({
    id: `C:0:${c.name.slice(0, CATEGORY_ID_MAX)}`,
    title: c.name,
    description: `${orderable(c).length} to choose from`,
  }));
  if (shown.length > (page + 1) * LIST_ITEMS_PER_MESSAGE)
    rows.push({ id: `K:${page + 1}`, title: 'More', description: 'More categories' });
  if (rows.length === 0)
    return linkButton(
      `Nothing can be ordered here right now. ${websiteLine(store)}`,
      'Order on the website',
      store.menuUrl,
    );
  return list(`Pick a category. ${websiteLine(store)}`, 'Categories', rows);
}

/** A category's items that can be ordered, with their prices, nine to a message. */
function items(menu: BotMenu, store: BotStore, name: string, page: number): BotReply {
  const category = menu.categories.find((c) => c.name.slice(0, CATEGORY_ID_MAX) === name);
  const shown = category ? orderable(category) : [];
  if (shown.length === 0) return categories(menu, store, 0);
  const rows = shown
    .slice(page * LIST_ITEMS_PER_MESSAGE, (page + 1) * LIST_ITEMS_PER_MESSAGE)
    .map((item) => ({
      id: `I:${item.id}`,
      title: item.name,
      description: `₹${item.price}${item.needsWebsite ? ' · options on the website' : ''}`,
    }));
  if (shown.length > (page + 1) * LIST_ITEMS_PER_MESSAGE)
    rows.push({ id: `C:${page + 1}:${name}`, title: 'More', description: `More in ${name}` });
  return list(`${category?.name ?? name}. ${websiteLine(store)}`, 'Items', rows);
}

function findItem(menu: BotMenu, itemId: string): BotMenuItem | undefined {
  for (const category of menu.categories) {
    const found = category.items.find((item) => item.id === itemId);
    if (found) return found;
  }
  return undefined;
}

/** A tap on an item: how many, or why it is the website's. */
function askQuantity(chat: BotChat, itemId: string, facts: BotFacts): BotTurn {
  const { store } = facts;
  const menu = facts.menu as BotMenu;
  const item = UUID.test(itemId) ? findItem(menu, itemId) : undefined;
  const done = (replies: BotReply[]): BotTurn => ({
    replies,
    chat: { ...chat, state: {} },
    effects: [],
  });
  if (!item || !item.available)
    return done([soldOut(item?.name ?? 'That item', store), ...cartButtons(chat.cart, store)]);
  if (item.needsWebsite)
    return done([
      linkButton(
        `${item.name} has options to choose. Add it on the website: ${itemUrl(store, item.id)}`,
        'Choose on the website',
        itemUrl(store, item.id),
      ),
    ]);
  if (!chat.cart.some((line) => line.itemId === item.id) && chat.cart.length >= menu.maxLines)
    return done([
      text(
        `Your cart already has ${menu.maxLines} different items, the most one order can hold. ${websiteLine(store)}`,
      ),
      ...cartButtons(chat.cart, store),
    ]);
  return {
    replies: [
      buttons(
        `How many ${item.name} (₹${item.price} each)? Tap one, or type a number up to ${menu.maxQuantityPerItem}. ${websiteLine(store)}`,
        QUICK_QUANTITIES.filter((n) => n <= menu.maxQuantityPerItem).map((n) => [
          `Q:${n}`,
          String(n),
        ]),
      ),
    ],
    chat: { ...chat, state: { awaiting: 'quantity', itemId: item.id } },
    effects: [],
  };
}

/** Sets the item's quantity in the chat's cart (a second tap on an item changes it), checked against the menu now. */
function addToCart(chat: BotChat, quantity: number, itemId: string, facts: BotFacts): BotTurn {
  const { store } = facts;
  const menu = facts.menu as BotMenu;
  const item = findItem(menu, itemId);
  const keep = (replies: BotReply[]): BotTurn => ({ replies, chat, effects: [] });
  if (!item || !item.available || item.needsWebsite)
    return {
      replies: [soldOut(item?.name ?? 'That item', store), ...cartButtons(chat.cart, store)],
      chat: { ...chat, state: {} },
      effects: [],
    };
  const max = Math.min(menu.maxQuantityPerItem, item.stock ?? Number.POSITIVE_INFINITY);
  if (quantity < 1 || quantity > max)
    return keep([
      text(
        item.stock !== null && item.stock < menu.maxQuantityPerItem && quantity > item.stock
          ? `Only ${item.stock} ${item.name} left. Send a number from 1 to ${max}. ${websiteLine(store)}`
          : `Send a number from 1 to ${max}. ${websiteLine(store)}`,
      ),
    ]);
  const others = chat.cart.filter((line) => line.itemId !== itemId);
  if (others.length === chat.cart.length && chat.cart.length >= menu.maxLines)
    return {
      replies: [
        text(
          `Your cart already has ${menu.maxLines} different items, the most one order can hold. ${websiteLine(store)}`,
        ),
      ],
      chat: { ...chat, state: {} },
      effects: [],
    };
  const cart = [...others, { itemId, quantity }];
  const next = { ...chat, cart, state: {} };
  return { replies: cartButtons(cart, store, menu), chat: next, effects: [] };
}

function soldOut(name: string, store: BotStore): BotReply {
  return text(`Sorry, ${name} can't be ordered right now. ${websiteLine(store)}`);
}

function cartLines(cart: CartLine[], menu?: BotMenu): string {
  return cart
    .map((line) => `${line.quantity} × ${(menu && findItem(menu, line.itemId)?.name) ?? 'an item'}`)
    .join('\n');
}

/** "Add more" or "Review and pay", under what the cart holds. */
function cartButtons(cart: CartLine[], store: BotStore, menu?: BotMenu): BotReply[] {
  if (cart.length === 0) return [];
  return [
    buttons(`In your cart:\n${cartLines(cart, menu)}\n\n${websiteLine(store)}`, [
      ['SHOP', 'Add more'],
      ['REVIEW', 'Review and pay'],
    ]),
  ];
}

/** "Review and pay": the handoff link opens the cart on the website, which prices it and takes the order. */
function review(chat: BotChat, facts: BotFacts): BotReply[] {
  const { store } = facts;
  if (chat.cart.length === 0)
    return [buttons(`Your cart is empty. ${websiteLine(store)}`, [['SHOP', 'Add items']])];
  return [
    linkButton(
      facts.handoffUrl
        ? `Your cart:\n${cartLines(chat.cart, facts.menu)}\n\nThe website shows the total and takes the payment. The link opens your cart once, within ${CART_HANDOFF_MINUTES} minutes.`
        : `Your cart:\n${cartLines(chat.cart, facts.menu)}\n\nThe website shows the total and takes the payment.`,
      'Review and pay',
      facts.handoffUrl ?? store.menuUrl,
    ),
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// The shared number's café picker (P16 PR 02, D3): no café chosen yet, so no store's facts; pure like the rest.

/** The cafés one page of the picker lists (the list's ten rows, less one for More). */
export const PICKER_PAGE = 9;
const PICK = 'STORE:';
const PICK_PAGE = 'STORES:';

export interface PickerCafe {
  id: string;
  name: string;
  area: string | null;
}

/** "Which café?": a page of the cafés on the shared number, with More when there are others. */
export function cafePicker(cafes: PickerCafe[], page: number): BotReply[] {
  if (cafes.length === 0)
    return [{ kind: 'text', text: 'No café answers on this number yet. Try again later.' }];
  const last = Math.max(0, Math.ceil(cafes.length / PICKER_PAGE) - 1);
  const at = Math.min(Math.max(0, page), last);
  const rows = cafes.slice(at * PICKER_PAGE, (at + 1) * PICKER_PAGE).map((cafe) => ({
    id: `${PICK}${cafe.id}`,
    title: cafe.name,
    ...(cafe.area && { description: cafe.area }),
  }));
  if (at < last)
    rows.push({ id: `${PICK_PAGE}${at + 1}`, title: 'More cafés', description: 'The next page' });
  return [list('Which café do you want to talk to?', 'Choose a café', rows)];
}

/** What a tap on the picker names: a café (to check against the list: the bot trusts no tap) or a page; else null. */
export function pickerTap(id: string | null): { storeId: string } | { page: number } | null {
  if (!id) return null;
  if (id.startsWith(PICK)) return { storeId: id.slice(PICK.length) };
  const page = /^STORES:(\d{1,3})$/.exec(id)?.[1];
  return page === undefined ? null : { page: Number(page) };
}
