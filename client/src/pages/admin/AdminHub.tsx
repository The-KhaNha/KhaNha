import { AdminNav } from '../../features/admin/AdminNav';

/** `/admin` on a phone: every section by group. On a desktop the rail shows the same list beside a section. */
export function AdminHubPage() {
  return <AdminNav variant="hub" />;
}
