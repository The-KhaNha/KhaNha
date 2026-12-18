import { ErrorState } from '../../components/ErrorState';
import { Skeleton } from '../../components/Skeleton';
import { useT } from '../../lib/i18n';
import type { Complaint } from '../../types/api';
import { useComplaintPhoto } from './useComplaints';

/**
 * A complaint's photo, drawn from a blob fetched with the session's token (never from a URL in the page). READY is the
 * picture, with a retry when it cannot be fetched; the other states say what they are.
 */
export function ComplaintPhoto({
  complaintId,
  state,
}: {
  complaintId: string;
  state: NonNullable<Complaint['photo']>;
}) {
  const t = useT();
  const { url, isLoading, error, retry } = useComplaintPhoto(complaintId, state === 'READY');
  if (state === 'PROCESSING')
    return <p className="text-caption text-muted">{t('The photo is being checked.')}</p>;
  if (state === 'FAILED')
    return <p className="text-caption text-muted">{t("The photo couldn't be used.")}</p>;
  if (error)
    return (
      <ErrorState
        compact
        title={t("The photo didn't load.")}
        message={error.message}
        onRetry={retry}
        unreachable={error.isUnreachable}
        code={error.code}
      />
    );
  if (isLoading || !url)
    return (
      <div aria-busy aria-label={t('Loading the photo')} className="aspect-4/3 w-full">
        <Skeleton className="h-full w-full rounded-control" />
      </div>
    );
  return (
    <div className="aspect-4/3 w-full">
      <img
        src={url}
        alt={t('Photo of the problem')}
        className="h-full w-full rounded-control bg-surface-2 object-contain"
      />
    </div>
  );
}
