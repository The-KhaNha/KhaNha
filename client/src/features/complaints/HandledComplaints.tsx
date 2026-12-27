import { useState } from 'react';
import { Inbox } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Skeleton } from '../../components/Skeleton';
import { TimeText } from '../../components/TimeText';
import { cn } from '../../lib/cn';
import { tr, useT } from '../../lib/i18n';
import { useNow } from '../../lib/useNow';
import type { ComplaintView, Decision } from '../../services/complaints';
import { ApiError } from '../../services/api';
import type { HandledComplaint } from '../../types/api';
import { AnswerSheet } from './AnswerSheet';
import { ComplaintPhoto } from './ComplaintPhoto';
import {
  ESCALATION_REASONS,
  STORE_ANSWER_HOURS,
  ageAgainstLimit,
  kindLabel,
  statusLine,
} from './complaintRules';

/** What a list of complaints needs of the read behind it (a `useResource`). */
export interface ComplaintsRead {
  data: HandledComplaint[] | null;
  isLoading: boolean;
  error: ApiError | null;
  reload: () => void;
  /** When it was last read. */
  updatedAt: number | null;
}

function HandledCard({
  complaint,
  refund,
  now,
  onAnswer,
}: {
  complaint: HandledComplaint;
  refund: boolean;
  now: number;
  onAnswer: (complaint: HandledComplaint, decision: Decision, note: string) => Promise<unknown>;
}) {
  const t = useT();
  const [answering, setAnswering] = useState(false);
  const line = statusLine(complaint);
  const age = ageAgainstLimit(complaint, now);
  // A café answers its OPEN ones within the 48 hours; an admin the ESCALATED ones. The café's list also holds what it
  // handed over or let run out, which the server would refuse it.
  const mayAnswer = refund
    ? complaint.status === 'OPEN' && !age.late
    : complaint.status === 'ESCALATED';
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
      <p className="text-caption text-muted">
        <bdi>{complaint.customerName}</bdi>
        {complaint.order &&
          ` · ${t('Order {number} at {store}', { number: complaint.order.orderNumber, store: complaint.order.storeName })}`}
        {' · '}
        <TimeText iso={complaint.createdAt} withDay />
      </p>
      {complaint.status === 'OPEN' && (
        <div>
          <p
            className={cn('text-caption font-semibold', age.late ? 'text-brand-700' : 'text-muted')}
          >
            {age.late
              ? t('Past {limit} hours: an admin takes it over.', { limit: STORE_ANSWER_HOURS })
              : t('{hours} of {limit} hours used', { hours: age.hours, limit: STORE_ANSWER_HOURS })}
          </p>
          <div
            role="progressbar"
            aria-label={t('Time to answer')}
            aria-valuemin={0}
            aria-valuemax={STORE_ANSWER_HOURS}
            aria-valuenow={Math.min(age.hours, STORE_ANSWER_HOURS)}
            className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2"
          >
            <div
              className={cn('h-full', age.late ? 'bg-brand-500' : 'bg-gold-500')}
              style={{ width: `${age.ratio * 100}%` }}
            />
          </div>
        </div>
      )}
      {complaint.escalationReason && (
        <p className="text-caption font-semibold text-brand-700">
          {t(ESCALATION_REASONS[complaint.escalationReason])}
        </p>
      )}
      <p className="wrap-anywhere whitespace-pre-line text-body">
        <bdi>{complaint.body}</bdi>
      </p>
      {complaint.photo && <ComplaintPhoto complaintId={complaint.id} state={complaint.photo} />}
      {complaint.storeNote && (
        <div className="rounded-control bg-surface-2 px-4 py-3 text-body">
          <p className="eyebrow text-muted">{t("The café's note")}</p>
          <p className="mt-1 wrap-anywhere whitespace-pre-line">
            <bdi>{complaint.storeNote}</bdi>
          </p>
        </div>
      )}
      {complaint.resolutionNote && (
        <div className="rounded-control bg-surface-2 px-4 py-3 text-body">
          <p className="eyebrow text-muted">{t('Answer given')}</p>
          <p className="mt-1 wrap-anywhere whitespace-pre-line">
            <bdi>{complaint.resolutionNote}</bdi>
          </p>
        </div>
      )}
      {mayAnswer && (
        <Button variant="secondary" fullWidth onClick={() => setAnswering(true)}>
          {t('Answer')}
        </Button>
      )}
      {answering && (
        <AnswerSheet
          refund={refund}
          onAnswer={(decision, note) => onAnswer(complaint, decision, note)}
          onClose={() => setAnswering(false)}
        />
      )}
    </Card>
  );
}

/**
 * A manager's or an admin's complaints: Open (oldest first, each against its 48 hours) or Answered, with the photo and
 * an Answer sheet. The caller owns the read and the answer; an answer reloads the list.
 */
export function HandledComplaints({
  read,
  view,
  onView,
  refund,
  answer,
  openCount,
}: {
  read: ComplaintsRead;
  view: ComplaintView;
  onView: (view: ComplaintView) => void;
  refund: boolean;
  answer: (
    complaint: HandledComplaint,
    decision: Decision,
    note: string,
  ) => Promise<HandledComplaint>;
  /** Shown on the Open button: "Open (3)", or "Open (200+)" for a list the server cut. */
  openCount?: string;
}) {
  const t = useT();
  const { data, isLoading, error, reload } = read;
  // A complaint's age is measured to the live clock (a minute is finer than the hours it shows).
  const now = useNow(60_000).getTime();
  // Held here, not in the card: a complaint someone else answered leaves the open list, and its sheet with it.
  const [conflict, setConflict] = useState(false);
  const onAnswer = async (complaint: HandledComplaint, decision: Decision, note: string) => {
    const saved = await answer(complaint, decision, note);
    reload();
    // The API keeps the FIRST answer: a second reviewer, or a retry with another note, gets it back unchanged. A
    // hand-over is read by its reason, not its status: an admin may have resolved it since.
    const same =
      decision === 'REFUND_ASKED'
        ? saved.escalationReason === 'REFUND_ASKED' && (saved.storeNote ?? '') === note
        : saved.resolution === decision && (saved.resolutionNote ?? '') === note;
    setConflict(!same);
    if (!same)
      throw new ApiError(409, 'ALREADY_ANSWERED', tr('This complaint was already answered.'));
  };
  return (
    <div className="space-y-3">
      <div role="group" aria-label={t('Show')} className="flex flex-wrap gap-1">
        {(['open', 'resolved'] as const).map((v) => (
          <Button
            key={v}
            variant={v === view ? 'primary' : 'secondary'}
            aria-pressed={v === view}
            onClick={() => onView(v)}
          >
            {v === 'open' ? t('Open') : t('Answered')}
            {v === 'open' && openCount !== undefined && ` (${openCount})`}
          </Button>
        ))}
      </div>
      {conflict && (
        <p role="alert" className="text-sm font-semibold text-brand-700">
          {t('This complaint was already answered.')}{' '}
          {t('The answer that stands is under Answered.')}
        </p>
      )}
      {isLoading ? (
        <div className="space-y-3" aria-busy aria-label={t('Loading complaints')}>
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : error && !data ? (
        <ErrorState
          compact
          title={t("We couldn't load the complaints.")}
          message={error.message}
          onRetry={reload}
          unreachable={error.isUnreachable}
          code={error.code}
        />
      ) : (
        <>
          {error && (
            <ErrorState
              compact
              title={t('Showing the saved list')}
              message={t("We couldn't refresh it just now.")}
              retryLabel={t('Retry')}
              onRetry={reload}
              unreachable={error.isUnreachable}
            />
          )}
          {data?.length === 0 ? (
            <EmptyState
              icon={Inbox}
              tone="neutral"
              title={view === 'open' ? t('No open complaints.') : t('No answered complaints yet.')}
            />
          ) : (
            data?.map((complaint) => (
              <HandledCard
                key={complaint.id}
                complaint={complaint}
                refund={refund}
                now={now}
                onAnswer={onAnswer}
              />
            ))
          )}
        </>
      )}
    </div>
  );
}
