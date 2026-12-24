import { useState } from 'react';
import { HandledComplaints } from '../complaints/HandledComplaints';
import { useEscalatedComplaints } from '../complaints/useComplaints';
import { resolveComplaint, type ComplaintView } from '../../services/complaints';
import { LIST_MAX } from '../complaints/complaintRules';
import { useAdminOpenComplaints, useMfaRecheck } from './adminGate';
import { cappedCount } from './complaintsSummary';

/** The complaints that reached the platform: written to the grievance officer, past the review limit, a refund asked, or 48 hours unanswered. */
export function EscalatedComplaints() {
  const [view, setView] = useState<ComplaintView>('open');
  const read = useEscalatedComplaints(view);
  useMfaRecheck(read.error);
  const hubRead = useAdminOpenComplaints();
  return (
    <>
      <p className="mb-3 text-sm text-muted">
        Written to the grievance officer, or a café did not answer or asked for a refund. No refund
        is paid from here yet.
      </p>
      <HandledComplaints
        read={read}
        view={view}
        onView={setView}
        refund={false}
        openCount={
          view === 'open' && read.data ? cappedCount(read.data.length, LIST_MAX) : undefined
        }
        answer={async (complaint, decision, note) => {
          const saved = await resolveComplaint(complaint.id, {
            decision: decision === 'DECLINED' ? 'DECLINED' : 'PUT_RIGHT',
            ...(note && { note }),
          });
          // The hub's count comes from the console's read, not from this page's.
          hubRead?.reload();
          return saved;
        }}
      />
    </>
  );
}
