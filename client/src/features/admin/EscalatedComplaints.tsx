import { useState } from 'react';
import { Card } from '../../components/Card';
import { HandledComplaints } from '../complaints/HandledComplaints';
import { useEscalatedComplaints } from '../complaints/useComplaints';
import { resolveComplaint, type ComplaintView } from '../../services/complaints';
import { useMfaRecheck } from './adminGate';

/** The complaints that reached the platform: written to the grievance officer, past the review limit, a refund asked, or 48 hours unanswered. */
export function EscalatedComplaints() {
  const [view, setView] = useState<ComplaintView>('open');
  const read = useEscalatedComplaints(view);
  useMfaRecheck(read.error);
  return (
    <Card as="section" padding="lg" aria-label="Escalated complaints">
      <h2 className="text-xl font-extrabold">Escalated complaints</h2>
      <p className="mb-3 mt-1 text-sm text-muted">
        Written to the grievance officer, or a café did not answer or asked for a refund. No refund
        is paid from here yet.
      </p>
      <HandledComplaints
        read={read}
        view={view}
        onView={setView}
        refund={false}
        answer={(complaint, decision, note) =>
          resolveComplaint(complaint.id, {
            decision: decision === 'DECLINED' ? 'DECLINED' : 'PUT_RIGHT',
            ...(note && { note }),
          })
        }
      />
    </Card>
  );
}
