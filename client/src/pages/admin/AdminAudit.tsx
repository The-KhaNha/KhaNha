import { History } from 'lucide-react';
import { EmptyState } from '../../components/EmptyState';

/** `/admin/audit`: who changed what, and when. */
export function AdminAuditPage() {
  return <EmptyState icon={History} tone="neutral" title="Audit log" description="Coming next." />;
}
