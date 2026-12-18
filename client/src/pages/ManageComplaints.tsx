import { useState } from 'react';
import { HandledComplaints } from '../features/complaints/HandledComplaints';
import { useStoreComplaints } from '../features/complaints/useComplaints';
import { useT } from '../lib/i18n';
import { decideComplaint, type ComplaintView } from '../services/complaints';
import type { StoreSummary } from '../types/api';

/** `/manage/:storeSlug/complaints` (`complaints.decide`): what customers reported about this store's collected orders. */
export function ManageComplaintsTab({ store }: { store: Pick<StoreSummary, 'id'> }) {
  const t = useT();
  const [view, setView] = useState<ComplaintView>('open');
  const read = useStoreComplaints(store.id, view);
  return (
    <div className="space-y-3 pt-4">
      <h2 className="text-lg font-extrabold">{t('Complaints')}</h2>
      <HandledComplaints
        read={read}
        view={view}
        onView={setView}
        refund
        answer={(complaint, decision, note) =>
          decideComplaint(store.id, complaint.id, { decision, ...(note && { note }) })
        }
      />
    </div>
  );
}
