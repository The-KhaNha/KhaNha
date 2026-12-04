import { useEffect } from 'react';
import { matchPath, NavLink, useLocation } from 'react-router-dom';
import { House, ReceiptText, Settings, UserRound, type LucideIcon } from 'lucide-react';
import { shellTabs, storeHref, manageHome } from '../features/manage/manageRules';
import { useStoreEntries } from '../features/manage/useStoreEntries';
import { cn } from '../lib/cn';
import { LAST_STORE_KEY, type Section } from '../lib/hosts';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** Marks the tab active on every path under this pattern, not only its own link (Manage has several tabs). */
  activeUnder?: string;
}

const customerItems: NavItem[] = [
  { to: '/', label: 'Home', icon: House, end: true },
  { to: '/orders', label: 'Orders', icon: ReceiptText },
  { to: '/profile', label: 'Profile', icon: UserRound },
];

const readLastStore = (): string | null => {
  try {
    return sessionStorage.getItem(LAST_STORE_KEY);
  } catch {
    return null;
  }
};

/**
 * The staff section's tabs: Home (the stores), Orders (the board of the store in the URL, else the last one opened in
 * this tab, else the first store with a board; no tab when none has one, never a second link to Home) and, only where
 * the account may manage that store, Manage. Every link stays a
 * staff path: on the staff host a customer path is a jump to the customer site.
 */
function useStaffItems(): NavItem[] {
  const { pathname } = useLocation();
  const { user, entries } = useStoreEntries();
  const slug = matchPath('/staff/:slug/*', pathname)?.params.slug ?? null;
  useEffect(() => {
    try {
      if (slug) sessionStorage.setItem(LAST_STORE_KEY, slug);
    } catch {
      // Storage blocked: the Orders tab just falls back to the stores list.
    }
  }, [slug]);
  const last = readLastStore();
  const store =
    entries.find((e) => e.slug === slug) ??
    entries.find((e) => e.slug === last) ??
    (user ? entries.find((e) => shellTabs(user, e).includes('board')) : undefined) ??
    (entries.length === 1 ? entries[0] : undefined);
  const tabs = user && store ? shellTabs(user, store) : [];
  const items: NavItem[] = [{ to: '/staff', label: 'Home', icon: House, end: true }];
  if (store && tabs.includes('board'))
    items.push({
      to: storeHref(store.slug, 'board'),
      label: 'Orders',
      icon: ReceiptText,
      end: true,
    });
  if (store && tabs.includes('manage'))
    items.push({
      to: storeHref(store.slug, 'manage', manageHome(store.isTemplate)),
      label: 'Manage',
      icon: Settings,
      activeUnder: '/staff/:slug/manage/*',
    });
  return items;
}

/**
 * Fixed bottom navigation. Never animates on route changes; the active pill just recolours. On a short screen (a phone
 * on its side, `short:`) each tab puts its label beside the icon in a 48px row (never under 44px, even with text scaled
 * below 100%), so the content keeps the height.
 */
/** The section picks the tabs; the admin section is one page and has none. */
export function BottomNav({ section }: { section: Section }) {
  if (section === 'admin') return null;
  return section === 'staff' ? <StaffNav /> : <Tabs items={customerItems} />;
}

function StaffNav() {
  return <Tabs items={useStaffItems()} />;
}

function Tabs({ items }: { items: NavItem[] }) {
  const { pathname } = useLocation();
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-line/70 bg-surface/92 backdrop-blur-md pb-safe"
    >
      <div
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
        className="mx-auto grid h-16 max-w-md md:max-w-lg short:h-12 short:min-h-[44px]"
      >
        {items.map(({ to, label, icon: Icon, end, activeUnder }) => {
          const under = activeUnder ? matchPath(activeUnder, pathname) !== null : false;
          return (
            <NavLink
              key={label}
              to={to}
              end={end}
              className={({ isActive: own }) =>
                cn(
                  'relative flex flex-col items-center justify-center gap-1 text-2xs font-semibold transition-colors short:flex-row short:gap-1.5',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus',
                  own || under ? 'text-brand-600' : 'text-muted hover:text-ink',
                )
              }
            >
              {({ isActive: own }) => (
                <>
                  <span
                    className={cn(
                      'grid h-8 w-12 place-items-center rounded-full transition-colors duration-200',
                      (own || under) && 'bg-brand-50',
                    )}
                  >
                    <Icon
                      className="h-[22px] w-[22px]"
                      strokeWidth={own || under ? 2.4 : 2}
                      aria-hidden
                    />
                  </span>
                  {label}
                </>
              )}
            </NavLink>
          );
        })}
      </div>
    </nav>
  );
}
