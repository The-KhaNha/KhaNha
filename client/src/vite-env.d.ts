/// <reference types="vite/client" />

/** client/package.json version, injected by `define` (lib/appVersion.ts). */
declare const __APP_VERSION__: string;
/** Build commit (GIT_COMMIT at build time, else 'local'), injected by `define` (lib/appVersion.ts). */
declare const __APP_COMMIT__: string;

interface ImportMetaEnv {
  /** The Supabase project the browser signs in to. Must be the same project the API's SUPABASE_URL points at. */
  readonly VITE_SUPABASE_URL?: string;
  /** Publishable key (sb_publishable_...) of that project. Safe to ship: RLS keeps it out of every table. */
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  /** Minimum level for lib/logger: debug, info, warn, error or silent. Unset: debug in dev, warn in builds. */
  readonly VITE_LOG_LEVEL?: string;
  /** Request timeout in ms for services/api.ts. Unset: 15000. */
  readonly VITE_REQUEST_TIMEOUT_MS?: string;
  /** The customer, staff and admin hosts, with a port if any (lib/hosts.ts). Unset: one origin, sections by path. */
  readonly VITE_CUSTOMER_HOST?: string;
  readonly VITE_STAFF_HOST?: string;
  readonly VITE_ADMIN_HOST?: string;
}

interface Window {
  /** The landing page's read, started by public/boot.js before the app ran; services/api.ts request() takes it once. */
  __KHANHA_EARLY__?: {
    path: string;
    response: Promise<Response>;
    /** A response not taken by this time (ms since the epoch) is stale. */
    expires: number;
    controller: AbortController;
  };
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
