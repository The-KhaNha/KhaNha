import { useState } from 'react';
import { Mail } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ErrorState } from '../../components/ErrorState';
import { Skeleton } from '../../components/Skeleton';
import { useT } from '../../lib/i18n';
import { ComplaintCard } from './ComplaintCard';
import { ReportSheet } from './ReportSheet';
import { useMyComplaints } from './useComplaints';

/**
 * On `/policies` for a signed-in customer: "Contact the grievance officer" for a complaint about no single order, and
 * all of the caller's own complaints with their answers (a notification about one that is about no order leads here).
 */
export function OfficerComplaints() {
  const t = useT();
  const mine = useMyComplaints();
  const [open, setOpen] = useState(false);
  const complaints = mine.data ?? [];
  return (
    <Card as="section" padding="lg" aria-label={t('Your complaints')}>
      <h2 className="text-lg font-extrabold leading-tight">{t('Your complaints')}</h2>
      <p className="mt-2 text-body text-muted">
        {t(
          'A problem that is not about one order, or one a café did not put right, can go to our grievance officer.',
        )}
      </p>
      <Button
        variant="secondary"
        fullWidth
        className="mt-3"
        iconLeft={<Mail className="h-4 w-4" aria-hidden />}
        onClick={() => setOpen(true)}
      >
        {t('Contact the grievance officer')}
      </Button>
      <div className="mt-4 space-y-3">
        {mine.isLoading ? (
          <div aria-busy aria-label={t('Loading your complaints')}>
            <Skeleton className="h-24 w-full" />
          </div>
        ) : mine.error && !mine.data ? (
          <ErrorState
            compact
            title={t("We couldn't load your complaints.")}
            message={mine.error.message}
            onRetry={mine.reload}
            unreachable={mine.error.isUnreachable}
            code={mine.error.code}
          />
        ) : complaints.length === 0 ? (
          <p className="text-body text-muted">{t('You have not reported anything.')}</p>
        ) : (
          complaints.map((complaint) => (
            <ComplaintCard key={complaint.id} complaint={complaint} showOrder />
          ))
        )}
      </div>
      {open && <ReportSheet order={null} onChanged={mine.reload} onClose={() => setOpen(false)} />}
    </Card>
  );
}
