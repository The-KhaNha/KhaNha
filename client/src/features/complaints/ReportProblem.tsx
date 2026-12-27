import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Flag } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ErrorState } from '../../components/ErrorState';
import { Skeleton } from '../../components/Skeleton';
import { useT } from '../../lib/i18n';
import { ComplaintCard } from './ComplaintCard';
import { ComplaintPhotoSend } from './ComplaintPhotoSend';
import { ReportSheet } from './ReportSheet';
import { useMyComplaints } from './useComplaints';

/**
 * The foot of a collected order's page: "Report a problem" until there is a complaint about it, then that complaint and
 * where it stands (a photo that failed or never went can be sent until it is answered). Not for an order that is not collected: only a collected
 * order can be reported (the server decides whether its window is still open).
 */
export function ReportProblem({ order }: { order: { id: string; orderNumber: number } }) {
  const t = useT();
  const mine = useMyComplaints();
  const [open, setOpen] = useState(false);
  const about = (mine.data ?? []).filter((c) => c.order?.id === order.id);

  if (mine.isLoading)
    return (
      <Card padding="lg" aria-busy aria-label={t('Loading your complaints')}>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="mt-3 h-11 w-full rounded-control" />
      </Card>
    );
  if (mine.error && !mine.data)
    return (
      <ErrorState
        compact
        title={t("We couldn't load your complaints.")}
        message={mine.error.message}
        onRetry={mine.reload}
        unreachable={mine.error.isUnreachable}
        code={mine.error.code}
      />
    );

  return (
    <>
      {about.length > 0 ? (
        about.map((complaint) => (
          <ComplaintCard key={complaint.id} complaint={complaint}>
            {/* One that failed, or never went (the sheet closed while it was sending), can still go until it is answered. */}
            {(complaint.photo === 'FAILED' || complaint.photo === null) &&
              complaint.status !== 'RESOLVED' && (
                <ComplaintPhotoSend complaintId={complaint.id} onSent={mine.reload} />
              )}
            {complaint.status === 'RESOLVED' && (
              <Link
                to="/policies"
                className="inline-flex min-h-11 items-center rounded-control text-caption font-semibold text-brand-700 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                {t('Not settled? Contact the grievance officer')}
              </Link>
            )}
          </ComplaintCard>
        ))
      ) : (
        <Card padding="lg">
          <h3 className="eyebrow text-muted">{t('Something wrong?')}</h3>
          <p className="mt-2 text-body text-muted">
            {t("Tell the café's counter first. If it is not put right, report it here.")}
          </p>
          <Button
            data-testid="journey-report-problem"
            variant="secondary"
            fullWidth
            className="mt-3"
            iconLeft={<Flag className="h-4 w-4" aria-hidden />}
            onClick={() => setOpen(true)}
          >
            {t('Report a problem')}
          </Button>
        </Card>
      )}
      {open && <ReportSheet order={order} onChanged={mine.reload} onClose={() => setOpen(false)} />}
    </>
  );
}
