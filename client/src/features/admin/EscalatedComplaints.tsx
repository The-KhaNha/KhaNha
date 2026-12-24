import { useEffect, useState } from 'react';
import { HandledComplaints } from '../complaints/HandledComplaints';
import { useEscalatedComplaints } from '../complaints/useComplaints';
import { resolveComplaint, type ComplaintView } from '../../services/complaints';
import { LIST_MAX } from '../complaints/complaintRules';
import { useAdminOpenComplaints, useMfaRecheck } from './adminGate';
import { cappedCount } from './complaintsSummary';

/** The complaints that reached the platform: written to the grievance officer, past the review limit, a refund asked, or 48 hours unanswered. */
export function EscalatedComplaints() {
  const [view, setView] = useState<ComplaintView>('open');
  const hubRead = useAdminOpenComplaints();
  // Inside the console, Open is its read (the hub's count too); only Answered, or a standalone render, reads here.
  const shared = view === 'open' ? hubRead : null;
  const own = useEscalatedComplaints(view, !shared);
  const read = shared ?? own;
  useMfaRecheck(read.error);
  // Refresh a queue the console loaded earlier; a first request still in flight (a direct link) is left alone.
  const [refresh] = useState(() => (hubRead?.updatedAt ? hubRead.reload : undefined));
  useEffect(() => refresh?.(), [refresh]);
  return (
    <>
      <p className="mb-3 text-sm text-muted">
        Written to the grievance officer, or a café did not answer or asked for a refund. No refund
        is paid from here yet.
      </p>
      <HandledComplaints
        read={read}
        view={view}
        onView={(next) => {
          // Coming back to Open does not remount, so refresh the console's read here.
          if (next === 'open' && view !== 'open' && hubRead?.updatedAt) hubRead.reload();
          setView(next);
        }}
        refund={false}
        openCount={
          view === 'open' && read.data ? cappedCount(read.data.length, LIST_MAX) : undefined
        }
        answer={(complaint, decision, note) =>
          resolveComplaint(complaint.id, {
            decision: decision === 'DECLINED' ? 'DECLINED' : 'PUT_RIGHT',
            ...(note && { note }),
          })
        }
      />
    </>
  );
}
