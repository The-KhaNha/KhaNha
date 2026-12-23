// Production serves one build on three hosts (P8 PR 05b): the apex for customers, `staff.` for the board and
// its Manage pages, `admin.` for /admin. Each host is its own browser origin, so each keeps its own sign-in. With the host
// names unset (local, CI, the staging build) every section stays on one origin with paths, and nothing here acts.

export type Section = 'customer' | 'staff' | 'admin';
export interface Hosts {
  customer?: string;
  staff?: string;
  admin?: string;
}
interface Place {
  /** location.host: the name, and the port when there is one. */
  host: string;
  protocol: string;
  pathname: string;
  search: string;
  hash: string;
}

const SECTION_HOME: Record<Section, string> = { customer: '/', staff: '/staff', admin: '/admin' };
// Signing in, registering, a forgotten password and the profile (with its sign-out) work on every host. Google returns
// to /auth/callback on the host the sign-in began on: its storage holds the PKCE verifier.
// Notifications, the policies and the legal pages too: staff and admin reach them from their profile, and the customer
// host must not claim them.
const SHARED = [
  '/login',
  '/register',
  '/forgot-password',
  '/auth/callback',
  '/profile',
  '/notifications',
  '/policies',
  '/legal',
];

const under = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

/**
 * The section a path belongs to, or null for a path every host serves. Lower-cased first: the router matches routes
 * case-insensitively, so `/Admin` must leave the apex like `/admin`.
 */
export function sectionOfPath(path: string): Section | null {
  const pathname = path.toLowerCase();
  if (SHARED.some((p) => under(pathname, p))) return null;
  if (['/staff', '/join'].some((p) => under(pathname, p))) return 'staff';
  if (under(pathname, '/admin')) return 'admin';
  return 'customer';
}

const configured = (hosts: Hosts): hosts is Required<Hosts> =>
  Boolean(hosts.customer && hosts.staff && hosts.admin);

/** A section's home path: where a link meant for "home" goes without leaving the section's host. */
export const sectionHome = (section: Section): string => SECTION_HOME[section];

const SECTION_KEY = 'khanha_section';
/** The store this tab last opened in the staff shell (the staff Orders tab, components/BottomNav). */
export const LAST_STORE_KEY = 'khanha_last_store';

/** Remembers the store this tab opened, for the staff Orders tab. The board hides the nav, so it calls this itself. */
export function rememberStore(slug: string): void {
  try {
    sessionStorage.setItem(LAST_STORE_KEY, slug);
  } catch {
    // Storage blocked: the Orders tab falls back to the first store with a board.
  }
}

/** Drops what this tab remembers of the shell when a session starts or ends: which stores a person works at is theirs. */
export function forgetShellMemory(): void {
  try {
    sessionStorage.removeItem(SECTION_KEY);
    sessionStorage.removeItem(LAST_STORE_KEY);
  } catch {
    // Storage blocked: nothing was kept.
  }
}

/**
 * The section whose chrome this page wears: the host's when the three hosts are set, else the path's. A shared path
 * (the profile) takes the last section visited in this tab (sessionStorage), `customer` when there is none, so a staff
 * member on the profile keeps the staff tabs instead of the customer ones.
 */
export function currentSection(
  pathname: string,
  place: Pick<Place, 'host'>,
  hosts: Hosts,
): Section {
  const own = sectionOfHost(place.host, hosts) ?? sectionOfPath(pathname);
  try {
    if (own) {
      // Only staff and admin are remembered: customer is the default, and nothing stays behind after a sign-out.
      if (own === 'customer') sessionStorage.removeItem(SECTION_KEY);
      else sessionStorage.setItem(SECTION_KEY, own);
      return own;
    }
    const last = sessionStorage.getItem(SECTION_KEY);
    return last === 'staff' || last === 'admin' ? last : 'customer';
  } catch {
    // Storage blocked: the shared path falls back to the customer chrome, never an error.
    return own ?? 'customer';
  }
}

/** Null for a host that is none of the three (CloudFront's own name before go-live): no routing by host there. */
function sectionOfHost(host: string, hosts: Hosts): Section | null {
  if (!configured(hosts)) return null;
  // Host names are case-insensitive: a build value written in capitals must still match location.host.
  const same = (setting: string) => setting.toLowerCase() === host.toLowerCase();
  if (same(hosts.customer)) return 'customer';
  if (same(hosts.staff)) return 'staff';
  if (same(hosts.admin)) return 'admin';
  return null;
}

/**
 * Where this address should be instead, or null to stay: a full URL on another host for a path of another section
 * (old links and bookmarks still land, the invite's fragment included), or the section's home for `/` on `staff.`
 * and `admin.`.
 */
export function hostRedirect(place: Place, hosts: Hosts): string | null {
  const here = sectionOfHost(place.host, hosts);
  if (here === null || !configured(hosts)) return null;
  // The query and fragment ride along, as they do across hosts below.
  if (place.pathname === '/' && here !== 'customer')
    return `${SECTION_HOME[here]}${place.search}${place.hash}`;
  const wanted = sectionOfPath(place.pathname);
  if (wanted === null || wanted === here) return null;
  return `${place.protocol}//${hosts[wanted]}${place.pathname}${place.search}${place.hash}`;
}

/** A link to `path`: the path itself on its own host, a full URL when it lives on another. */
export function hrefFor(path: string, place: Pick<Place, 'host' | 'protocol'>, hosts: Hosts) {
  const here = sectionOfHost(place.host, hosts);
  const wanted = sectionOfPath(path);
  if (here === null || !configured(hosts) || wanted === null || wanted === here) return path;
  return `${place.protocol}//${hosts[wanted]}${path}`;
}

/**
 * `hrefFor` as an absolute URL, for a link that leaves the app (an invite shared in a chat): on the host that serves
 * the path, whichever host built it. An owner link made on `admin.` otherwise opened there and had to redirect.
 */
export function absoluteHref(path: string, place: Pick<Place, 'host' | 'protocol'>, hosts: Hosts) {
  return new URL(hrefFor(path, place, hosts), `${place.protocol}//${place.host}`).href;
}

/** After sign-in: `target` when this host serves it, else this host's own home (a sign-in here is for here). */
export function homeOnHost(target: string, host: string, hosts: Hosts): string {
  const here = sectionOfHost(host, hosts);
  const wanted = sectionOfPath(target);
  return here === null || wanted === null || wanted === here ? target : SECTION_HOME[here];
}
