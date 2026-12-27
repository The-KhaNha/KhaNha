import type { ReactNode } from 'react';
import { Card } from '../../components/Card';
import { TimeText } from '../../components/TimeText';
import { cn } from '../../lib/cn';
import { useT } from '../../lib/i18n';
import type { Complaint } from '../../types/api';
import { ComplaintPhoto } from './ComplaintPhoto';
import { kindLabel, statusLine } from './complaintRules';

/**
 * One of the customer's own complaints with where it stands: Received, With our team, or the answer and the reason
 * given. `children` is for what follows it (sending a photo again).
 */
export function ComplaintCard({
  complaint,
  showOrder = false,
  children,
}: {
  complaint: Complaint;
  /** Name the order it is about (the list of all of them); the order page already is that order. */
  showOrder?: boolean;
  children?: ReactNode;
}) {
  const t = useT();
  const line = statusLine(complaint);
  return (
    <Card
      as="article"
      padding="lg"
      className="space-y-3"
      aria-label={t(kindLabel(complaint.kind))}
      data-testid="journey-complaint"
      data-complaint-id={complaint.id}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-extrabold">{t(kindLabel(complaint.kind))}</h3>
        <span className={cn('rounded-full px-2.5 py-1 text-xs font-semibold', line.tone)}>
          {t(line.label)}
        </span>
      </div>
      {showOrder && (
        <p className="text-caption text-muted">
          {complaint.order
            ? t('Order {number} at {store}', {
                number: complaint.order.orderNumber,
                store: complaint.order.storeName,
              })
            : t('Not about one order')}
        </p>
      )}
      <p className="wrap-anywhere whitespace-pre-line text-body">
        <bdi>{complaint.body}</bdi>
      </p>
      {complaint.photo && <ComplaintPhoto complaintId={complaint.id} state={complaint.photo} />}
      <p className="text-caption text-muted">
        {t(line.text)} <TimeText iso={complaint.resolvedAt ?? complaint.createdAt} withDay />
      </p>
      {complaint.resolutionNote && (
        <div className="rounded-control bg-surface-2 px-4 py-3 text-body">
          <p className="eyebrow text-muted">{t('Their answer')}</p>
          <p className="mt-1 wrap-anywhere whitespace-pre-line">
            <bdi>{complaint.resolutionNote}</bdi>
          </p>
        </div>
      )}
      {children}
    </Card>
  );
}
