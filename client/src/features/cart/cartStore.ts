import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { safeJSONStorage } from '../../lib/safeStorage';
import type { MenuItem, MenuResponse, ModifierGroup } from '../../types/api';
import fallbacks from '../../config/fallbacks.json';
import {
  availableQuantity,
  lineLimit,
  optionsUnorderable,
  sameKind,
  type CartLimits,
} from './cartRules';

/** The limits used until a menu says otherwise (config/fallbacks.json, parity-tested against the store defaults). */
const DEFAULT_LIMITS: CartLimits = fallbacks.storeDefaults;

/** The cart's localStorage key: persist writes it, the cross-tab listener watches it. */
const CART_KEY = 'khanha_cart';

/** A modifier option on a cart line, as the menu showed it when added (P3.2). */
export interface CartOption {
  id: string;
  groupName: string;
  name: string;
  /** Whole rupees, may be negative. */
  priceDelta: number;
}

export interface CartLine {
  /** The item and its options (lineKeyOf): two lines of one item with different options are two lines. */
  lineKey: string;
  menuItemId: string;
  name: string;
  /** The item's price plus its options' deltas, as the cart shows and the order expects it. */
  unitPrice: number;
  options: CartOption[];
  imageUrl: string | null;
  quantity: number;
  /**
   * How many the shop can sell right now, from the last menu the app saw or the server's answer at checkout:
   * null = no stock limit, 0 = sold out / off the menu. Prices are deliberately never refreshed this way (only `syncPrices`, after a PRICE_CHANGED refusal).
   */
  maxQuantity: number | null;
  /**
   * The line's options can no longer be ordered as chosen (one switched off or gone, a required choice with no
   * default to fill it), from the last menu the app saw. Missing on carts saved before it existed: fine.
   */
  optionsStale?: boolean;
  /** The customer's note for this line ("less spicy"), sent only where the store and the run take notes (P7-B.5). */
  note?: string;
}

/**
 * The pre-order run a cart is for (P7-B.5), as the menu showed it when the first line went in. A cart is ASAP (null) or
 * one run: the two never mix, and neither do two runs (cartRules sameKind).
 */
export interface CartRun {
  runId: string;
  name: string;
  cutoffAt: string;
  pickupFrom: string;
  pickupUntil: string;
  allowNotes: boolean;
}

/** An item's line key: its id alone without options, so a plain item's line is addressed by the item id. */
export function lineKeyOf(menuItemId: string, optionIds: string[]): string {
  return optionIds.length ? `${menuItemId}:${[...optionIds].sort().join(',')}` : menuItemId;
}

/**
 * Nothing serves a bundled /images/ photo since P3 PR 12b (it comes back as the app's HTML): null shows the line's
 * placeholder. Applied to saved carts (migrate) and to every new line, because a retained menu cache can still hold
 * such a URL until its refresh lands, and a menu load never rewrites a line's photo.
 */
function servedImageUrl(url: string | null): string | null {
  return url?.startsWith('/images/') ? null : url;
}

/** How many of an item the cart holds in its other lines (stock and the per-item cap are the item's, not a line's). */
function otherQuantity(lines: CartLine[], line: Pick<CartLine, 'menuItemId' | 'lineKey'>): number {
  return lines.reduce(
    (sum, l) =>
      l.menuItemId === line.menuItemId && l.lineKey !== line.lineKey ? sum + l.quantity : sum,
    0,
  );
}

/** A required group of `item` that `chosen` has nothing in gets its available defaults, at most maxSelect. */
function requiredDefaults(
  item: MenuItem,
  groups: Record<string, ModifierGroup>,
  chosen: CartOption[],
): CartOption[] {
  return (item.modifierGroupIds ?? []).flatMap((id) => {
    const group = groups[id];
    if (!group || group.minSelect === 0) return [];
    if (group.options.some((o) => chosen.some((c) => c.id === o.id))) return [];
    return group.options
      .filter((o) => o.isDefault && o.isAvailable)
      .slice(0, group.maxSelect)
      .map((o) => ({ id: o.id, groupName: group.name, name: o.name, priceDelta: o.priceDelta }));
  });
}

/** The store a cart belongs to: one cart holds one store's items (P2). */
export interface CartStoreRef {
  id: string;
  slug: string;
  name: string;
}

interface CartState {
  storeId: string | null;
  storeSlug: string | null;
  storeName: string | null;
  lines: CartLine[];
  /** The pre-order run the cart is for; null for an ordinary (ASAP) cart. */
  run: CartRun | null;
  /**
   * The WhatsApp chat's cart this one was filled from ("Review and pay", P7-B PR 26), sent with checkout so the order
   * page can link that chat. Not personal: it proves nothing, and the server links only a matching proved phone.
   */
  handoffId: string | null;
  setHandoff: (id: string | null) => void;
  /** The store's limits from its last menu (`MenuResponse.rules`); persisted so the cart page has them without a menu. */
  limits: CartLimits;
  /** Records a loaded menu's rules; an older menu without them keeps the defaults. */
  setLimits: (rules: CartLimits | undefined) => void;
  /**
   * Adds `quantity` (default 1) of a menu item, never past its stock or the store's per-item cap. `store` is the
   * menu's store: an empty cart takes it, and a cart holding another store's items refuses (the caller confirms the
   * replacement first, then clears).
   */
  /** Every line belongs to `store`: an order is placed for exactly one store, so a cart never holds lines without one. */
  /** `run` is the pre-order run the line is for (null: ASAP); a cart of the other kind refuses, as for a store. */
  add: (
    item: MenuItem,
    quantity: number,
    store: CartStoreRef,
    options?: CartOption[],
    run?: CartRun | null,
  ) => void;
  /** A line's note; empty removes it. */
  setNote: (lineKey: string, note: string) => void;
  /** Drops every line's typed note; the lines stay. For a session boundary (features/auth/authStore.ts). */
  clearNotes: () => void;
  /** No-op once the item is at its limit across its lines (the stepper shakes instead). */
  increment: (lineKey: string) => void;
  /** Never goes below 1: at quantity 1 the line is removed instead. */
  decrement: (lineKey: string) => void;
  remove: (lineKey: string) => void;
  clear: () => void;
  /** Resolves a flagged line: trims it to what its item has left, or removes it when nothing is. */
  fix: (lineKey: string) => void;
  /** Records what the server said is left of one item, on every line of it (a checkout error's `details.available`). */
  setAvailability: (menuItemId: string, available: number | null) => void;
  /** Refreshes every line's limit from a freshly loaded menu. Prices, names and photos are left alone. */
  syncAvailability: (items: MenuItem[], groups?: Record<string, ModifierGroup>) => void;
  syncOptions: (items: MenuItem[], groups?: Record<string, ModifierGroup>) => void;
  /**
   * Sets every line's price to the menu's, its options' deltas included (an option gone from `groups` keeps its
   * delta). Only after the server refused an order over a price change (PRICE_CHANGED).
   */
  syncPrices: (items: MenuItem[], groups?: Record<string, ModifierGroup>) => void;
}

/** What survives a reload; the actions are recreated by the store. */
interface PersistedCart {
  storeId: string | null;
  storeSlug: string | null;
  storeName: string | null;
  lines: CartLine[];
  limits?: CartLimits;
  /** Missing on carts saved before pre-orders: an ordinary cart. */
  run?: CartRun | null;
  /** Missing on carts saved before the cart handoff: none. */
  handoffId?: string | null;
}

/**
 * A saved menu's key, of any cache version: a store's id, slug and name do not change shape. Matched here rather than
 * importing CACHE_PREFIX, which would close an import cycle (useResource, api, authStore, this file).
 */
const SAVED_MENU_KEY = /^khanha_cache:v\d+:menu/;

/** The store of the saved (persisted) menu that lists this item, if any menu on this device does. */
function storeOfSavedMenuItem(menuItemId: string): CartStoreRef | null {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) keys.push(localStorage.key(i) ?? '');
  } catch {
    return null; // storage blocked
  }
  for (const key of keys.filter((k) => SAVED_MENU_KEY.test(k))) {
    // Per entry: a damaged or odd-shaped copy (a throw here) must not hide a good one further on.
    try {
      const menu = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<MenuResponse> | null;
      if (
        menu?.store?.id &&
        menu.categories?.some((c) => c.items.some((it) => it.id === menuItemId))
      )
        return { id: menu.store.id, slug: menu.store.slug, name: menu.store.name };
    } catch {
      // next entry
    }
  }
  return null;
}

/** Applies `update` to one line; returns the SAME array when nothing changed so the store can skip the update. */
function updateLine(
  lines: CartLine[],
  lineKey: string,
  update: (line: CartLine) => CartLine | null,
): CartLine[] {
  let changed = false;
  const next = lines.flatMap((line) => {
    if (line.lineKey !== lineKey) return [line];
    const updated = update(line);
    if (updated === line) return [line];
    changed = true;
    return updated ? [updated] : [];
  });
  return changed ? next : lines;
}

/** Returns the untouched state when the lines did not change, so zustand notifies nobody. */
function withLines(
  state: CartState,
  lines: CartLine[],
): CartState | Pick<CartState, 'lines' | 'handoffId'> | Pick<CartState, 'lines'> {
  if (lines === state.lines) return state;
  // An emptied cart is no longer the WhatsApp chat's: the next one must not record its order against that handoff.
  return lines.length === 0 ? { lines, handoffId: null } : { lines };
}

/**
 * A line's `optionsStale` by this menu. A menu without choices (an older API, persisted before P3.2) says nothing
 * about them, so the line keeps what it had; so does a pre-order line whose run the menu no longer lists. A run with
 * fixed choices takes none from the customer (the server adds its own), so only a line carrying some is stale.
 */
function staleOptions(
  line: CartLine,
  item: MenuItem | undefined,
  groups: Record<string, ModifierGroup> | undefined,
  run: CartRun | null,
): boolean | undefined {
  if (!item || !groups) return line.optionsStale;
  if (run) {
    const listed = item.preorder?.find((r) => r.runId === run.runId);
    if (!listed) return line.optionsStale;
    if (!listed.allowModifiers) return line.options.length > 0;
  }
  return optionsUnorderable(item, groups, line.options);
}

/**
 * `set` that skips an update returning the same state. persist writes after every `set`, even `set(state => state)`,
 * so a stale tab's no-op action would write its old lines over another tab's newer `khanha_cart`.
 */
function setIfChanged(
  set: (next: CartState | Partial<CartState>) => void,
  get: () => CartState,
  update: (state: CartState) => CartState | Partial<CartState>,
): void {
  const state = get();
  const next = update(state);
  if (next !== state) set(next);
}

export const useCartStore = create<CartState>()(
  persist(
    (set, get) => ({
      storeId: null,
      storeSlug: null,
      storeName: null,
      lines: [],
      run: null,
      handoffId: null,
      limits: DEFAULT_LIMITS,

      setHandoff(id) {
        set({ handoffId: id });
      },

      setLimits(rules) {
        const limits = rules ?? DEFAULT_LIMITS;
        setIfChanged(set, get, (state) =>
          state.limits.maxQuantityPerItem === limits.maxQuantityPerItem &&
          state.limits.lowStockThreshold === limits.lowStockThreshold
            ? state
            : { limits },
        );
      },

      add(item, quantity = 1, store, options = [], run = null) {
        setIfChanged(set, get, (state) => {
          if (state.lines.length > 0 && state.storeId !== store.id) return state;
          if (!sameKind(state, run)) return state;
          const maxQuantity = availableQuantity(item);
          const lineKey = lineKeyOf(
            item.id,
            options.map((o) => o.id),
          );
          // The stock just seen is the item's: every line of it takes it, or a sibling keeps a stale higher limit.
          let synced = false;
          const lines = state.lines.map((l) => {
            if (l.menuItemId !== item.id || l.maxQuantity === maxQuantity) return l;
            synced = true;
            return { ...l, maxQuantity };
          });
          const limit =
            lineLimit(maxQuantity, state.limits) -
            otherQuantity(lines, { menuItemId: item.id, lineKey });
          if (limit <= 0) return synced ? { lines } : state;

          const existing = lines.find((line) => line.lineKey === lineKey);
          if (!existing) {
            const line: CartLine = {
              lineKey,
              menuItemId: item.id,
              name: item.name,
              unitPrice: options.reduce((sum, o) => sum + o.priceDelta, item.price),
              options,
              imageUrl: servedImageUrl(item.imageUrl),
              quantity: Math.min(limit, Math.max(1, quantity)),
              maxQuantity,
            };
            return {
              lines: [...lines, line],
              storeId: store.id,
              storeSlug: store.slug,
              storeName: store.name,
              run: state.lines.length > 0 ? state.run : run,
            };
          }
          // A line already over its limit is left as is (the cart flags it); otherwise top it up to the limit.
          const nextQuantity =
            existing.quantity >= limit
              ? existing.quantity
              : Math.min(limit, existing.quantity + quantity);
          const next = updateLine(lines, lineKey, (l) =>
            l.quantity === nextQuantity ? l : { ...l, quantity: nextQuantity },
          );
          return next === state.lines ? state : { lines: next };
        });
      },

      increment(lineKey) {
        setIfChanged(set, get, (state) =>
          withLines(
            state,
            updateLine(state.lines, lineKey, (l) =>
              l.quantity + otherQuantity(state.lines, l) >= lineLimit(l.maxQuantity, state.limits)
                ? l
                : { ...l, quantity: l.quantity + 1 },
            ),
          ),
        );
      },

      decrement(lineKey) {
        set((state) =>
          withLines(
            state,
            updateLine(state.lines, lineKey, (l) =>
              l.quantity <= 1 ? null : { ...l, quantity: l.quantity - 1 },
            ),
          ),
        );
      },

      remove(lineKey) {
        set((state) =>
          withLines(
            state,
            state.lines.filter((l) => l.lineKey !== lineKey),
          ),
        );
      },

      clear() {
        set({
          lines: [],
          storeId: null,
          storeSlug: null,
          storeName: null,
          run: null,
          handoffId: null,
        });
      },

      setNote(lineKey, note) {
        const text = note.trim() ? note : undefined;
        setIfChanged(set, get, (state) =>
          withLines(
            state,
            updateLine(state.lines, lineKey, (l) => (l.note === text ? l : { ...l, note: text })),
          ),
        );
      },

      clearNotes() {
        setIfChanged(set, get, (state) =>
          state.lines.some((l) => l.note !== undefined)
            ? { lines: state.lines.map(({ note: _note, ...line }) => line) }
            : state,
        );
      },

      fix(lineKey) {
        setIfChanged(set, get, (state) =>
          withLines(
            state,
            updateLine(state.lines, lineKey, (l) => {
              const limit = lineLimit(l.maxQuantity, state.limits) - otherQuantity(state.lines, l);
              // Options that can't be ordered: the customer adds the item again with new choices.
              if (limit <= 0 || l.optionsStale) return null;
              return l.quantity > limit ? { ...l, quantity: limit } : l;
            }),
          ),
        );
      },

      setAvailability(menuItemId, available) {
        setIfChanged(set, get, (state) => {
          let changed = false;
          const lines = state.lines.map((l) => {
            if (l.menuItemId !== menuItemId || l.maxQuantity === available) return l;
            changed = true;
            return { ...l, maxQuantity: available };
          });
          return changed ? { lines } : state;
        });
      },

      // Calls `set` only when a line changed, for the reason on setIfChanged.
      syncAvailability(items, groups) {
        const state = get();
        const byId = new Map(items.map((item) => [item.id, item]));
        let changed = false;
        const lines = state.lines.map((line) => {
          const item = byId.get(line.menuItemId);
          // An item that vanished from the menu can't be ordered either.
          const maxQuantity = item ? availableQuantity(item) : 0;
          const optionsStale = staleOptions(line, item, groups, state.run);
          if (maxQuantity === line.maxQuantity && !!optionsStale === !!line.optionsStale)
            return line;
          changed = true;
          return { ...line, maxQuantity, optionsStale };
        });
        if (changed) set({ lines });
      },

      // Only `optionsStale`: stock (maxQuantity) is left alone so a checkout correction survives a later lines change.
      syncOptions(items, groups) {
        const state = get();
        const byId = new Map(items.map((item) => [item.id, item]));
        let changed = false;
        const lines = state.lines.map((line) => {
          const optionsStale = staleOptions(line, byId.get(line.menuItemId), groups, state.run);
          if (!!optionsStale === !!line.optionsStale) return line;
          changed = true;
          return { ...line, optionsStale };
        });
        if (changed) set({ lines });
      },

      syncPrices(items, groups = {}) {
        setIfChanged(set, get, (state) => {
          const byId = new Map(items.map((item) => [item.id, item]));
          const deltas = new Map(
            Object.values(groups).flatMap((g) =>
              g.options.map((o) => [o.id, o.priceDelta] as const),
            ),
          );
          let changed = false;
          const repriced = state.lines.map((line) => {
            const item = byId.get(line.menuItemId);
            if (!item) return line;
            const kept = line.options.map((o) => {
              const priceDelta = deltas.get(o.id) ?? o.priceDelta;
              return priceDelta === o.priceDelta ? o : { ...o, priceDelta };
            });
            // A required group the line chose nothing in (a line saved before the item had choices) takes the
            // defaults create_checkout would apply (priceLine's rule), so the price shown is the price charged.
            const filled = requiredDefaults(item, groups, kept);
            const options = [...kept, ...filled];
            const price = options.reduce((sum, o) => sum + o.priceDelta, item.price);
            if (
              filled.length === 0 &&
              price === line.unitPrice &&
              options.every((o, i) => o === line.options[i])
            )
              return line;
            changed = true;
            const lineKey = filled.length
              ? lineKeyOf(
                  item.id,
                  options.map((o) => o.id),
                )
              : line.lineKey;
            return { ...line, lineKey, unitPrice: price, options };
          });
          if (!changed) return state;
          // A re-keyed line may now match another: one line per key, quantities summed.
          const lines: CartLine[] = [];
          for (const line of repriced) {
            const same = lines.findIndex((l) => l.lineKey === line.lineKey);
            if (same < 0) lines.push(line);
            else lines[same] = { ...lines[same]!, quantity: lines[same]!.quantity + line.quantity };
          }
          return { lines };
        });
      },
    }),
    {
      name: CART_KEY,
      version: 4,
      storage: safeJSONStorage(),
      partialize: (state): PersistedCart => ({
        storeId: state.storeId,
        storeSlug: state.storeSlug,
        storeName: state.storeName,
        // `optionsStale` is derived per tab from that tab's menu: persisting it makes two tabs with different menus
        // flip it back and forth through storage events.
        lines: state.lines.map(({ optionsStale: _stale, ...line }) => line),
        limits: state.limits,
        run: state.run,
        handoffId: state.handoffId,
      }),
      // Carts saved before stock limits existed have no maxQuantity: treat them as unlimited until a menu load says
      // otherwise. A version-1 cart names no store: it takes the one whose saved menu holds its first line, and is
      // emptied when none does (a cart is cheap to rebuild; one sent to the wrong store is not). Before version 3 a
      // line had no options: its key is its item's id. Before version 4 a line could show a bundled /images/ photo, which
      // nothing serves since P3 PR 12b: it shows the placeholder instead (the next menu load does not touch lines).
      migrate: (persisted, version) => {
        // Lines of an older version lack the fields added since.
        type SavedLine = Omit<CartLine, 'lineKey' | 'options' | 'maxQuantity'> &
          Partial<Pick<CartLine, 'lineKey' | 'options' | 'maxQuantity'>>;
        const saved = persisted as
          (Partial<Omit<PersistedCart, 'lines'>> & { lines?: SavedLine[] }) | undefined;
        const lines = (saved?.lines ?? []).map((line) => ({
          ...line,
          lineKey: line.lineKey ?? line.menuItemId,
          options: line.options ?? [],
          maxQuantity: line.maxQuantity ?? null,
          imageUrl: servedImageUrl(line.imageUrl),
        }));
        if (version >= 2 && saved?.storeId)
          return {
            storeId: saved.storeId,
            storeSlug: saved.storeSlug ?? null,
            storeName: saved.storeName ?? null,
            lines,
            limits: saved.limits ?? DEFAULT_LIMITS,
          };
        const store = lines[0] && storeOfSavedMenuItem(lines[0].menuItemId);
        return {
          storeId: store ? store.id : null,
          storeSlug: store ? store.slug : null,
          storeName: store ? store.name : null,
          lines: store ? lines : [],
          limits: saved?.limits ?? DEFAULT_LIMITS,
        };
      },
    },
  ),
);

// Another tab's write reaches this one: without it a second checkout tab could pay the cart again after the first
// paid and emptied it, and a stale tab's add at another store would skip "Start a new cart?" (/break, P3 close). The
// event fires only in the other tabs; `key` is null when storage was cleared.
window.addEventListener('storage', (e) => {
  if (e.key !== CART_KEY && e.key !== null) return;
  // Removed or cleared: rehydrate() finds nothing and would keep this tab's stale lines, so empty explicitly. Decide
  // from what is stored now, not e.newValue: a queued removal can arrive after the other tab wrote a new cart.
  let current: string | null = null;
  try {
    current = localStorage.getItem(CART_KEY);
  } catch {
    // Storage unreadable: treat as absent.
  }
  if (current === null) useCartStore.getState().clear();
  else void useCartStore.persist.rehydrate();
});

/* Derived selectors — count and total are never stored. */
export const selectStoreName = (state: CartState) => state.storeName;
/** Where "browse the menu" goes: the menu of the store the cart holds items from, else the store list. */
export const selectMenuHref = (state: CartState) =>
  state.lines.length > 0 && state.storeSlug ? `/s/${state.storeSlug}/menu` : '/';
export const selectLimits = (state: CartState) => state.limits;
export const selectLines = (state: CartState) => state.lines;
export const selectCount = (state: CartState) =>
  state.lines.reduce((sum, l) => sum + l.quantity, 0);
export const selectTotal = (state: CartState) =>
  state.lines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
/** How many of an item the cart holds, across its lines. */
export const selectQuantityOf = (menuItemId: string) => (state: CartState) =>
  state.lines.reduce((sum, l) => (l.menuItemId === menuItemId ? sum + l.quantity : sum), 0);
