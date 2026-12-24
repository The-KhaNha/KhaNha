import { useMfaRecheck } from '../../features/admin/adminGate';
import { AdminNav } from '../../features/admin/AdminNav';
import { complaintsSummary } from '../../features/admin/complaintsSummary';
import { LIST_MAX } from '../../features/complaints/complaintRules';
import { useEscalatedComplaints } from '../../features/complaints/useComplaints';
import { useNow } from '../../lib/useNow';

/** `/admin` on a phone: every section by group. On a desktop the rail shows the same list beside a section. */
export function AdminHubPage() {
  // A failed read only loses the badge: the sections stay reachable.
  const { data, error } = useEscalatedComplaints('open');
  useMfaRecheck(error);
  const now = useNow(60_000).getTime();
  const waiting = data && complaintsSummary(data, LIST_MAX, now);
  return (
    <AdminNav
      variant="hub"
      counts={{ complaints: waiting?.count }}
      hints={{ complaints: waiting?.hint }}
    />
  );
}
