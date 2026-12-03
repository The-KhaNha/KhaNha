import { NavLink, useNavigate } from 'react-router-dom';
import { cn } from '../../lib/cn';
import { shellTabs, storeHref, type PickerEntry, type ShellTab } from './manageRules';
import { useStoreEntries } from './useStoreEntries';

const LABEL: Record<ShellTab, string> = { board: 'Board', manage: 'Manage' };

/** The selector's options: stores under their brand's name, a store known only by a membership loose at the top. */
function Options({ entries }: { entries: PickerEntry[] }) {
  const groups = [...new Set(entries.flatMap((e) => (e.group ? [e.group] : [])))];
  const option = (e: PickerEntry) => (
    <option key={e.id} value={e.slug}>
      {e.name}
      {e.note && e.note !== 'Brand template' ? ` (${e.note})` : ''}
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
export function StaffShellNav({ slug, active }: { slug: string; active: ShellTab }) {
  const { user, entries, owner } = useStoreEntries();
  const navigate = useNavigate();
  const entry = entries.find((e) => e.slug === slug);
  if (!user) return null;
  // An owner's stores arrive with the brands: keep the row's height so the page does not jump when they land.
  if (!entry) return owner ? <div className="h-11" aria-hidden /> : null;
  const tabs = shellTabs(user, entry);

  function choose(next: string) {
    const target = entries.find((e) => e.slug === next);
    if (!target) return;
    const allowed = shellTabs(user!, target);
    navigate(storeHref(next, allowed.includes(active) ? active : (allowed[0] ?? 'board')));
  }

  if (entries.length < 2 && tabs.length < 2) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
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
            <NavLink
              key={tab}
              to={storeHref(slug, tab)}
              // Manage's own tabs are nested under it, so the match is by prefix; the board's path is its own.
              end={tab === 'board'}
              className={({ isActive }) =>
                cn(
                  'grid min-h-11 place-items-center rounded-card px-4 text-sm font-semibold',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                  isActive ? 'bg-brand-500 text-white' : 'text-muted',
                )
              }
            >
              {LABEL[tab]}
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}
