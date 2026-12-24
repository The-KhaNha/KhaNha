import { createContext, useContext, useEffect, useRef } from 'react';
import type { useEscalatedComplaints } from '../complaints/useComplaints';
import type { useSiteSettings } from './useSiteSettings';

interface AdminGate {
  /** Read site settings again: the console shows the second-factor step if the API now answers MFA_REQUIRED. */
  recheck: () => void;
  /** The console's one settings read (also its second-factor check), shared so no section reads it a second time. */
  site: ReturnType<typeof useSiteSettings>;
  /** The console's one open-complaints read (the hub's count and the Complaints queue); the console refreshes it. */
  openComplaints: ReturnType<typeof useEscalatedComplaints>;
}

export const AdminGateContext = createContext<AdminGate | null>(null);

/** The console around a section; null when a section renders on its own (its tests). */
const useAdminGate = () => useContext(AdminGateContext);

/**
 * A section whose read answered MFA_REQUIRED (the second factor lapsed mid-session) asks the console to check again,
 * so the admin sees the code prompt instead of a section that silently renders nothing.
 */
export function useMfaRecheck(error: { code?: string } | null | undefined) {
  const gate = useAdminGate();
  const recheck = gate?.recheck;
  // While the console's own read is in flight it settles the question itself: a recheck then would cancel it and
  // send another (a deep link before the code would read settings three times on a slow connection).
  const settling = gate?.site.isLoading ?? false;
  // Once per refusal: a recheck that fails for another reason (timeout, 429) ends `settling` with the same error
  // still held, and asking again each time would loop.
  const checked = useRef<object | null>(null);
  useEffect(() => {
    if (error?.code !== 'MFA_REQUIRED' || settling || checked.current === error) return;
    checked.current = error;
    recheck?.();
  }, [error, settling, recheck]);
}

/** The shared settings read, for a section page (always inside the console). */
export function useAdminSite(): AdminGate['site'] {
  const gate = useAdminGate();
  if (!gate) throw new Error('useAdminSite outside the admin console');
  return gate.site;
}

/** The console's open complaints; null when a section renders on its own. */
export const useAdminOpenComplaints = () => useAdminGate()?.openComplaints ?? null;
