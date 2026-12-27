import {
  History,
  Megaphone,
  MessageCircle,
  MessageSquareWarning,
  SlidersHorizontal,
  Star,
  Store,
  Building2,
  ToggleLeft,
  type LucideIcon,
} from 'lucide-react';
import { cardClasses } from '../../components/Card';
import { NavRow } from '../../components/NavRow';
import { ADMIN_GROUPS, ADMIN_SECTIONS, adminHref, type AdminSectionPath } from './adminRules';

/** What each section is for, under its name on the hub. */
const HINTS: Record<AdminSectionPath, string> = {
  complaints: 'Escalated to the platform',
  reviews: 'Flagged, waiting for you',
  restaurants: 'Create one, invite its owner',
  stores: 'Suspend, restore or look inside one',
  whatsapp: "Set a café's number live",
  flags: 'Turn features on or off',
  notices: 'The banner over the store list',
  settings: 'Limits that apply to every store',
  audit: 'Who changed what, and when',
};

const ICONS: Record<AdminSectionPath, LucideIcon> = {
  complaints: MessageSquareWarning,
  reviews: Star,
  restaurants: Store,
  stores: Building2,
  whatsapp: MessageCircle,
  flags: ToggleLeft,
  notices: Megaphone,
  settings: SlidersHorizontal,
  audit: History,
};

/**
 * The console's sections by group: the hub on a phone, the rail beside the section on a desktop. One list, so the two
 * never disagree. A group with no section yet (Health, before P7.4) is left out.
 */
export function AdminNav({
  variant,
  counts,
  hints,
}: {
  variant: 'hub' | 'rail';
  /** Something waiting, shown as a badge on the row ("3", "200+"). */
  counts?: Partial<Record<AdminSectionPath, string>>;
  /** Replaces the section's static hint with a live one ("Oldest waiting 31 h"). */
  hints?: Partial<Record<AdminSectionPath, string>>;
}) {
  return (
    <nav aria-label="Admin sections" className={variant === 'rail' ? 'space-y-4' : 'space-y-5'}>
      {ADMIN_GROUPS.map((group) => {
        const sections = ADMIN_SECTIONS.filter((section) => section.group === group.id);
        if (sections.length === 0) return null;
        const headingId = `admin-group-${variant}-${group.id}`;
        return (
          <section key={group.id} aria-labelledby={headingId}>
            <h2
              id={headingId}
              className="mb-2 px-1 text-caption font-bold uppercase tracking-wide text-muted"
            >
              {group.label}
            </h2>
            <ul className={cardClasses('divide-y divide-line/70 overflow-hidden')}>
              {sections.map((section) => {
                const Icon = ICONS[section.path];
                return (
                  <li key={section.path}>
                    <NavRow
                      to={adminHref(section.path)}
                      icon={<Icon className="h-5 w-5" aria-hidden />}
                      label={section.label}
                      hint={
                        variant === 'hub'
                          ? (hints?.[section.path] ?? HINTS[section.path])
                          : undefined
                      }
                      count={counts?.[section.path]}
                      className="aria-[current=page]:bg-surface-2"
                    />
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </nav>
  );
}
