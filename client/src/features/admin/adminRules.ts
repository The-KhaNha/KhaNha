/**
 * The admin console's sections, grouped by the admin's job. One registry drives the routes, the hub, the desktop rail
 * and the top-bar titles, so a later section (Stores, Users, Payments: P7.4) is one entry plus one lazy page.
 *
 * No icons here: `appShell.ts` reads this for the titles and ships in the customer app's first chunk, so the icons stay
 * with the nav (`AdminNav.tsx`).
 */
export type AdminGroup = 'needs-you' | 'restaurants' | 'platform' | 'activity';

export const ADMIN_GROUPS: readonly { id: AdminGroup; label: string }[] = [
  { id: 'needs-you', label: 'Needs you' },
  { id: 'restaurants', label: 'Restaurants' },
  { id: 'platform', label: 'Platform' },
  { id: 'activity', label: 'Activity' },
];

export const ADMIN_SECTIONS = [
  {
    path: 'complaints',
    label: 'Complaints',
    group: 'needs-you',
    hint: 'Escalated to the platform',
  },
  {
    path: 'restaurants',
    label: 'Restaurants',
    group: 'restaurants',
    hint: 'Create one, invite its owner',
  },
  {
    path: 'whatsapp',
    label: 'WhatsApp numbers',
    group: 'restaurants',
    hint: "Set a café's number live",
  },
  { path: 'flags', label: 'Feature switches', group: 'platform', hint: 'Turn features on or off' },
  {
    path: 'notices',
    label: 'Platform notices',
    group: 'platform',
    hint: 'The banner over the store list',
  },
  {
    path: 'settings',
    label: 'Site settings',
    group: 'platform',
    hint: 'Limits that apply to every store',
  },
  { path: 'audit', label: 'Audit log', group: 'activity', hint: 'Who changed what, and when' },
] as const satisfies readonly { path: string; label: string; group: AdminGroup; hint: string }[];

export type AdminSection = (typeof ADMIN_SECTIONS)[number];
export type AdminSectionPath = AdminSection['path'];

/** The console's home: the hub on a phone, where every section's back arrow leads. */
export const ADMIN_HOME = '/admin';

export const adminHref = (path: AdminSectionPath) => `${ADMIN_HOME}/${path}`;
