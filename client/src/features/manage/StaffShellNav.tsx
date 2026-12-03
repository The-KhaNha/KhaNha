import { Link, useNavigate } from 'react-router-dom';
import { Skeleton } from '../../components/Skeleton';
import { cn } from '../../lib/cn';
import { manageHome, shellTabs, storeHref, type PickerEntry, type ShellTab } from './manageRules';
import { useStoreEntries, type BrandsRead } from './useStoreEntries';

const ROW = 'flex flex-wrap items-center gap-x-3 gap-y-2 py-2';
const LABEL: Record<ShellTab, string> = { board: 'Board', manage: 'Manage' };

/** A shell page of one store: Manage opens on its first tab directly (see manageHome). */
const hrefOf = (entry: PickerEntry, tab: ShellTab) =>
  storeHref(entry.slug, tab, tab === 'manage' ? manageHome(entry.isTemplate) : '');

/** The selector's options: stores under their brand's name, a store known only by a membership loose at the top. */
function Options({ entries }: { entries: PickerEntry[] }) {
  const groups = [...new Set(entries.flatMap((e) => (e.group ? [e.group] : [])))];
  const option = (e: PickerEntry) => (
    <option key={e.id} value={e.slug}>
      {e.name}
      {e.note && !e.isTemplate ? ` (${e.note})` : ''}
    </option>
  );
  return (
    <>
      {entries.filter((e) => !e.group).map(option)}
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {entries.filter((e) => e.group === g).map(option)}
        </optgroup>
      ))}
    </>
  );
}

/**
 * The staff shell's header row on the board and on Manage: the restaurant selector (hidden with a single store) and
 * the Board | Manage tabs (hidden when the account has only one of them). The selected store is the URL's `slug`.
 * Presentation only: the server's capability map decides every call.
 */
export function StaffShellNav({
  slug,
  active,
  brands,
}: {
  slug: string;
  active: ShellTab;
  /** The page's own read of the owner's brands: the nav never asks for them a second time. */
  brands: BrandsRead;
}) {
  const { user, entries, owner } = useStoreEntries(brands);
  const navigate = useNavigate();
  const entry = entries.find((e) => e.slug === slug);
  if (!user) return null;
  // An owner's stores arrive with the brands: hold the row in the same layout (a selector and two tabs, wrapping onto
  // two lines on a narrow phone like the real one) so the board does not jump when they land.
  if (!entry)
    return owner ? (
      <div className={ROW} aria-hidden>
        <Skeleton className="h-11 w-50" />
        <Skeleton className="h-11 w-41" />
      </div>
    ) : null;
  const tabs = shellTabs(user, entry);

  const choose = (next: string) => {
    const target = entries.find((e) => e.slug === next);
    if (!target) return;
    const allowed = shellTabs(user, target);
    navigate(hrefOf(target, allowed.includes(active) ? active : (allowed[0] ?? 'board')));
  };

  if (entries.length < 2 && tabs.length < 2) return null;
  return (
    <div className={ROW}>
      {entries.length > 1 && (
        <select
          aria-label="Restaurant"
          value={slug}
          onChange={(e) => choose(e.target.value)}
          className="min-h-11 min-w-0 max-w-full rounded-card border border-line bg-surface px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <Options entries={entries} />
        </select>
      )}
      {tabs.length > 1 && (
        <nav aria-label="Staff" className="flex gap-1">
          {tabs.map((tab) => (
            <Link
              key={tab}
              to={hrefOf(entry, tab)}
              // The page says which tab it is: Manage's link names one of its tabs, so a path match would miss the rest.
              aria-current={tab === active ? 'page' : undefined}
              className={cn(
                'grid min-h-11 place-items-center rounded-card px-4 text-sm font-semibold',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                tab === active ? 'bg-brand-500 text-white' : 'text-muted',
              )}
            >
              {LABEL[tab]}
            </Link>
          ))}
        </nav>
      )}
    </div>
  );
}
