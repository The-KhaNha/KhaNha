import type { MenuItem, MenuResponse, Usual } from '../../types/api';

/**
 * The menu's own item objects for the usuals, in their order, so the cart, stock limits and the item sheet behave as
 * everywhere. One the menu no longer sells is left out: the menu may be newer than the answer.
 */
export function usualItems(menu: MenuResponse, usuals: Usual[]): MenuItem[] {
  const byId = new Map(menu.categories.flatMap((c) => c.items).map((item) => [item.id, item]));
  return usuals.flatMap(({ menuItemId }) => {
    const item = byId.get(menuItemId);
    return item?.isAvailable ? [item] : [];
  });
}

export function usualHint(usuals: Usual[], itemId: string): string | undefined {
  const count = usuals.find((u) => u.menuItemId === itemId)?.orderCount;
  if (!count) return undefined;
  return count === 1 ? 'Ordered once' : `Ordered ${count} times`;
}
