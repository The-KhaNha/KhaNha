import { AuditLog } from '../../features/admin/AuditLog';

/** `/admin/audit`: who changed what, and when. */
export function AdminAuditPage() {
  return <AuditLog />;
}
