import { tr } from '../../lib/i18n';
import type { MyBrand, StoreRole, StoreStatus, StoreSummary, User } from '../../types/api';

/**
 * Whether the account may open `/manage` for this store: the owner of its brand, a MANAGER member, or an ADMIN
 * (who holds the pause and audit capabilities everywhere, docs/PERMISSIONS.md). The server enforces it again on
 * every write; this only decides what the client offers.
 */
export function canManage(user: User, store: Pick<StoreSummary, 'id' | 'brand'>): boolean {
  return (
    user.role === 'ADMIN' ||
    user.ownedBrands.some((b) => b.id === store.brand.id) ||
    user.memberships.some((m) => m.storeId === store.id && m.role === 'MANAGER')
  );
}

/**
 * Whether the account may edit the opening hours (`hours.edit`, docs/PERMISSIONS.md): the brand's owner or a MANAGER
 * member. An ADMIN can open `/manage` but holds no hours capability, so the editor is not offered.
 */
export const canEditHours = (user: User, store: Pick<StoreSummary, 'id' | 'brand'>): boolean =>
  user.ownedBrands.some((b) => b.id === store.brand.id) ||
  user.memberships.some((m) => m.storeId === store.id && m.role === 'MANAGER');

export const MANAGE_TABS = [
  { path: 'menu', label: tr('Menu') },
  { path: 'stock', label: tr('Stock') },
  { path: 'costs', label: tr('Costs') },
  { path: 'profile', label: tr('Profile') },
  { path: 'hours', label: tr('Hours') },
  { path: 'settings', label: tr('Settings') },
  { path: 'policy', label: tr('Cancellation') },
  { path: 'team', label: tr('Team') },
  { path: 'complaints', label: tr('Complaints') },
  { path: 'reviews', label: tr('Reviews') },
  { path: 'pre-orders', label: tr('Pre-orders') },
  { path: 'banner', label: tr('Banner') },
] as const;

/**
 * `settings.edit` and `team.manageStaff`: MANAGER and OWNER. An admin holds neither, so is offered neither the settings
 * editor nor the team tab.
 */
export function canEditSettings(user: User, store: Pick<StoreSummary, 'id' | 'brand'>): boolean {
  return (
    user.ownedBrands.some((b) => b.id === store.brand.id) ||
    user.memberships.some((m) => m.storeId === store.id && m.role === 'MANAGER')
  );
}

/** `costs.edit`: MANAGER and OWNER. Costs and margins are private to them: STAFF and an admin are offered nothing. */
export const canEditCosts = canEditSettings;

/** `policy.edit`: MANAGER and OWNER, like `settings.edit`. */
export const canEditPolicy = canEditSettings;

/** `team.manageManagers`: the brand's OWNER. Everyone else on the team page deals with STAFF only. */
export function canManageManagers(user: User, store: Pick<StoreSummary, 'brand'>): boolean {
  return user.ownedBrands.some((b) => b.id === store.brand.id);
}

/** Whether the viewer may remove this person (a manager may leave: remove themselves). */
export const canRemoveMember = (
  user: User,
  store: Pick<StoreSummary, 'brand'>,
  member: { role: StoreRole; userId: string },
): boolean =>
  member.role === 'STAFF' || member.userId === user.id || canManageManagers(user, store);

/** `menu.edit`: MANAGER and OWNER (an admin holds no menu capability). */
export const canEditMenu = canEditHours;

/**
 * The tabs a brand template has: what a new branch copies or falls back to (no kitchen, no team, no hours, no stock).
 * Its costs are its branches' defaults.
 */
export const TEMPLATE_TABS: readonly string[] = ['menu', 'costs', 'profile', 'settings'];

/** The staff shell's two pages of one store: the board and Manage. The only place these paths are built. */
export type ShellTab = 'board' | 'manage';

/** `/staff/:slug` (the board) or `/staff/:slug/manage[/tail]`; `tail` is a tab path (`hours`) and may carry a search. */
export const storeHref = (slug: string, tab: ShellTab, tail = ''): string =>
  tab === 'board' ? `/staff/${slug}` : `/staff/${slug}/manage${tail && `/${tail}`}`;

/**
 * The tab Manage opens on: a template has no hours, so its menu. Links name it, never a bare `/manage`: the index redirect
 * changes the path, and the page boundary keyed on the path remounts the page and reads everything twice.
 */
export const manageHome = (isTemplate: boolean): string => (isTemplate ? 'menu' : 'hours');

/** One row of the staff selector. `note` says what is unusual about it (a template, a draft, the person's role). */
export interface PickerEntry {
  id: string;
  slug: string;
  name: string;
  note: string | null;
  /** The brand's name, for grouping; null for a store known only by a membership. */
  group: string | null;
  brandId: string | null;
  isTemplate: boolean;
}

/**
 * Which tabs of the shell the account sees for a store (presentation only; the server's capability map decides every
 * call). A brand's owner: Board and Manage on a branch, Manage alone on the template (no kitchen). A MANAGER member:
 * both. A STAFF member: the board alone. An ADMIN with no role there: Manage alone (support: pause, audit).
 */
export function shellTabs(
  user: Pick<User, 'role' | 'ownedBrands' | 'memberships'>,
  store: Pick<PickerEntry, 'id' | 'brandId' | 'isTemplate'>,
): ShellTab[] {
  if (store.brandId && user.ownedBrands.some((b) => b.id === store.brandId))
    return store.isTemplate ? ['manage'] : ['board', 'manage'];
  const member = user.memberships.find((m) => m.storeId === store.id);
  if (member) return member.role === 'MANAGER' ? ['board', 'manage'] : ['board'];
  return user.role === 'ADMIN' ? ['manage'] : [];
}

const STATUS_NOTE: Record<StoreStatus, string | null> = {
  DRAFT: tr('Draft: not public yet'),
  ACTIVE: null,
  SUSPENDED: tr('Suspended'),
  // Never listed: a deleted branch has left the picker (pickerEntries).
  ARCHIVED: null,
};

/**
 * The selector's rows: each owned brand's template first, then its branches at every status but deleted (ARCHIVED, as
 * a deleted chain is left out whole); then the stores the
 * account is a MANAGER or STAFF member of; then, for an admin, the public stores. Each store once.
 */
export function pickerEntries(
  user: User,
  brands: MyBrand[] | null,
  publicStores: StoreSummary[] | null,
): PickerEntry[] {
  const rows: PickerEntry[] = [];
  const seen = new Set<string>();
  const add = (row: PickerEntry) => {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    rows.push(row);
  };
  for (const brand of brands ?? []) {
    // A deleted chain or branch has left the board and Manage: My brands lists it apart, read-only.
    if (brand.status === 'ARCHIVED') continue;
    const of = { group: brand.name, brandId: brand.id };
    if (brand.template)
      add({
        ...pick(brand.template),
        ...of,
        name: brand.name,
        note: tr('Brand template'),
        isTemplate: true,
      });
    for (const store of brand.stores)
      if (store.status !== 'ARCHIVED')
        add({ ...pick(store), ...of, note: STATUS_NOTE[store.status], isTemplate: false });
  }
  for (const m of user.memberships)
    add({
      id: m.storeId,
      slug: m.storeSlug,
      name: m.storeName,
      note: m.role === 'MANAGER' ? tr('Manager') : tr('Staff'),
      group: null,
      brandId: null,
      isTemplate: false,
    });
  if (user.role === 'ADMIN')
    for (const s of publicStores ?? [])
      add({
        id: s.id,
        slug: s.slug,
        name: s.name,
        note: null,
        group: s.brand.name,
        brandId: s.brand.id,
        isTemplate: false,
      });
  return rows;
}

const pick = (s: { id: string; slug: string; name: string }) => ({
  id: s.id,
  slug: s.slug,
  name: s.name,
});

/**
 * The id of the store `slug` names among the account's own (a MANAGER membership, an owned brand's branch or
 * template), read through the manage routes at any status; null when it is none of them (an admin then reads the
 * public store).
 */
export function ownStoreId(user: User, brands: MyBrand[] | null, slug: string): string | null {
  const m = user.memberships.find((x) => x.storeSlug === slug && x.role === 'MANAGER');
  if (m) return m.storeId;
  for (const brand of brands ?? []) {
    const store = [brand.template, ...brand.stores].find((s) => s?.slug === slug);
    if (store) return store.id;
  }
  return null;
}

/** The branch `slug` names among the owner's brands (never a template: it has no kitchen), or null. */
export const ownedBranch = (brands: MyBrand[] | null | undefined, slug: string) =>
  brands?.flatMap((b) => b.stores).find((s) => s.slug === slug && !s.isTemplate) ?? null;

/** `store.publish`: the brand's owner alone. */
export const canPublish = (user: User, brandId: string): boolean =>
  user.ownedBrands.some((b) => b.id === brandId);

/** "Delete chain" is offered once every branch of the chain is deleted (archive_brand refuses it before). */
export const canDeleteChain = (brand: Pick<MyBrand, 'status' | 'stores'>): boolean =>
  brand.status !== 'ARCHIVED' && brand.stores.every((s) => s.status === 'ARCHIVED');
