import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { MenuItem, MenuResponse, ModifierGroup, Order, OrderItem } from '../../types/api';
import { fetchStoreMenu } from '../../services/stores';
import { cartHoldsOtherStore } from '../stores/storeRules';
import { availableQuantity, lineLimit } from './cartRules';
import {
  chosenOptions,
  defaultSelection,
  itemGroups,
  missingGroups,
  type Selection,
} from '../menu/modifierRules';
import { selectQuantityOf, useCartStore, type CartOption, type CartStoreRef } from './cartStore';

/** Router-state key under which /cart receives one line per item that could not be added in full. */
export const REORDER_NOTICE_STATE = 'reorderNotice';

export function readReorderNotice(state: unknown): string[] {
  if (typeof state !== 'object' || state === null) return [];
  const notice = (state as Record<string, unknown>)[REORDER_NOTICE_STATE];
  return Array.isArray(notice)
    ? notice.filter((line): line is string => typeof line === 'string')
    : [];
}

/**
 * "Order Again": adds the order's items ON TOP of whatever is already in the cart (quantities merge),
 * using the CURRENT menu of the order's store for new lines' prices and every line's stock limit. Existing lines keep
 * their prices. Anything that could not be added in full is reported on the cart page, never silently dropped.
 * A cart that holds another store's items is replaced only after the customer confirms: render `<ReplaceCartSheet {...replace} />` when it is set.
 */
export function useReorder() {
  const navigate = useNavigate();
  const [reorderingId, setReorderingId] = useState<string | null>(null);

  const [asking, setAsking] = useState<Order | null>(null);

  /**
   * `replace`: the customer chose to replace the cart; it is emptied only once the new menu is in hand, and kept when
   * none of the order's items can be added.
   */
  async function run(order: Order, replace = false) {
    setReorderingId(order.id);
    let notice: string[];
    try {
      const menu = await fetchStoreMenu(order.store.slug);
      const kept = useCartStore.getState();
      if (replace) kept.clear();
      notice = addItemsToCart(
        order.store,
        order.items,
        menu.categories.flatMap((category) => category.items),
        menu.rules,
        menu.modifierGroups,
      );
      // Nothing of the order could be added (all sold out or gone): the other store's cart is not lost for it.
      if (replace && useCartStore.getState().lines.length === 0) useCartStore.setState(kept);
    } catch {
      notice = ["We couldn't load the menu, so nothing was added. Please try again."];
    }
    setReorderingId(null);
    navigate('/cart', { state: notice.length > 0 ? { [REORDER_NOTICE_STATE]: notice } : null });
  }

  function reorder(order: Order) {
    if (cartHoldsOtherStore(useCartStore.getState(), order.store.id)) setAsking(order);
    else void run(order);
  }

  const replace = asking && {
    fromName: useCartStore.getState().storeName ?? 'another store',
    toName: asking.store.name,
    onKeep: () => setAsking(null),
    onReplace: () => {
      setAsking(null);
      void run(asking, true);
    },
  };

  return { reorder, reorderingId, replace };
}

/**
 * A line's options as the current menu can still make them (P3.2): each one it still offers and has; a required
 * group left empty takes its defaults. `missing` names a required group no default can fill (the line cannot be
 * added), `dropped` the options the menu no longer has.
 */
function reorderOptions(
  item: MenuItem,
  wanted: Pick<OrderItem, 'modifiers'>,
  groups: Record<string, ModifierGroup> | undefined,
): { options: CartOption[]; dropped: string[]; missing: string | null } {
  const choices = itemGroups(item, groups);
  const ids = new Set((wanted.modifiers ?? []).flatMap((m) => (m.optionId ? [m.optionId] : [])));
  const defaults = defaultSelection(choices);
  const selection: Selection = Object.fromEntries(
    choices.map((g) => {
      const kept = g.options.filter((o) => o.isAvailable && ids.has(o.id)).map((o) => o.id);
      return [
        g.id,
        kept.length > 0
          ? kept.slice(0, g.maxSelect)
          : g.minSelect > 0
            ? (defaults[g.id] ?? [])
            : [],
      ];
    }),
  );
  const options = chosenOptions(choices, selection);
  const kept = new Set(options.map((o) => o.id));
  const dropped = (wanted.modifiers ?? [])
    .filter((m) => !m.optionId || !kept.has(m.optionId))
    .map((m) => m.optionName);
  return { options, dropped, missing: missingGroups(choices, selection)[0]?.name ?? null };
}

/** An item to add: an order's line (Order again) or a WhatsApp chat's (the cart handoff, which has no name or options). */
export interface WantedItem {
  menuItemId: string;
  quantity: number;
  name?: string;
  modifiers?: OrderItem['modifiers'];
}

/**
 * Adds items to the cart, each capped by what the menu can sell right now; a cart of another store is cleared by the
 * caller first. Returns the shortfalls, one line each, for the cart page: nothing is dropped silently.
 */
export function addItemsToCart(
  store: CartStoreRef,
  items: WantedItem[],
  menuItems: MenuItem[],
  rules: MenuResponse['rules'],
  groups?: Record<string, ModifierGroup>,
): string[] {
  const cart = useCartStore.getState();
  // Order again fills a cart for now: a cart held for a pre-order's pickup takes nothing else (P7-B.5).
  if (cart.lines.length > 0 && cart.run)
    return [`Your cart is a pre-order for ${cart.run.name}. Place it first, nothing was added`];
  cart.setLimits(rules);
  cart.syncAvailability(menuItems);
  const { limits } = useCartStore.getState();
  const byId = new Map(menuItems.map((item) => [item.id, item]));
  const notice: string[] = [];

  for (const wanted of items) {
    const item = byId.get(wanted.menuItemId);
    if (!item) {
      notice.push(`${wanted.name ?? 'An item'} is no longer on the menu, skipped`);
      continue;
    }
    // Sold only for a pickup its customer picks on the menu, never for now.
    if (item.preorder) {
      notice.push(`${item.name} is a pre-order: add it from the menu, skipped`);
      continue;
    }
    const available = availableQuantity(item);
    if (available === 0) {
      notice.push(`${item.name} is sold out, skipped`);
      continue;
    }

    const { options, dropped, missing } = reorderOptions(item, wanted, groups);
    if (missing) {
      notice.push(`${item.name}: choose its ${missing} again, skipped`);
      continue;
    }
    if (dropped.length > 0)
      notice.push(`${item.name}: ${dropped.join(', ')} no longer offered, added without`);

    const limit = lineLimit(available, limits);
    const inCart = selectQuantityOf(item.id)(useCartStore.getState());
    const added = Math.max(0, Math.min(wanted.quantity, limit - inCart));
    if (added > 0) cart.add(item, added, store, options);
    if (added < wanted.quantity) {
      const reason =
        available === null ? `max ${limits.maxQuantityPerItem} per order` : `only ${limit} left`;
      notice.push(
        added > 0
          ? `${item.name}: ${reason}, added ${added}`
          : `${item.name}: ${reason}, already in your cart`,
      );
    }
  }
  return notice;
}
