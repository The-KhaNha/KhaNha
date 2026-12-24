import { useState } from 'react';
import { Megaphone } from 'lucide-react';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { EmptyState } from '../../components/EmptyState';
import { ErrorState } from '../../components/ErrorState';
import { Pill } from '../../components/Pill';
import { Skeleton } from '../../components/Skeleton';
import { TimeText } from '../../components/TimeText';
import { useNow } from '../../lib/useNow';
import { dropPersisted, useResource } from '../../lib/useResource';
import {
  createAnnouncement,
  deleteAnnouncement,
  fetchAnnouncements,
  updateAnnouncement,
} from '../../services/announcements';
import type { Announcement } from '../../types/api';
import { BannerSlideForm } from '../manage/BannerSlideForm';
import { useMfaRecheck } from './adminGate';
import { noticeState, sortNotices } from './noticeRules';

/** `/admin/notices`: the platform's notices, the banner over the store list (no photo, no item). */
export function PlatformNotices() {
  const { data, isLoading, error, reload } = useResource(() => fetchAnnouncements(null), {
    key: 'admin:announcements',
  });
  useMfaRecheck(error);
  // The notice as it was when opened: a refresh that drops it (deleted meanwhile) leaves the editor an edit.
  const [open, setOpen] = useState<{ id: string | null; notice: Announcement | null } | null>(null);

  if (error?.code === 'MFA_REQUIRED') return null;

  // The store list saved on this device carries the old banner: drop it with every change.
  const changed = () => {
    setOpen(null);
    dropPersisted('stores');
    reload();
  };
  const saved = open?.notice ?? null;

  return (
    <section aria-label="Platform notices" className="space-y-4">
      <p className="text-sm text-muted">
        Slides over the list of cafés, for every customer, from their start to their end.
      </p>
      {open ? (
        <BannerSlideForm
          key={open.id ?? 'new'}
          storeId={null}
          saved={saved}
          onSave={async (input) => {
            // The opened row decides, not the latest list: a row deleted meanwhile must 404, never be re-created.
            if (open.id) await updateAnnouncement(null, open.id, input);
            else await createAnnouncement(null, input);
            changed();
          }}
          onDelete={
            saved
              ? async () => {
                  await deleteAnnouncement(null, saved.id);
                  changed();
                }
              : undefined
          }
          onCancel={() => setOpen(null)}
        />
      ) : isLoading ? (
        <Card padding="lg" aria-busy aria-label="Loading notices">
          <Skeleton className="h-11 w-full rounded-control" />
        </Card>
      ) : error || !data ? (
        <ErrorState
          compact
          unreachable={error?.isUnreachable}
          code={error?.code}
          title="Notices didn't load"
          message={error?.message}
          onRetry={reload}
        />
      ) : (
        <>
          <Button fullWidth onClick={() => setOpen({ id: null, notice: null })}>
            New notice
          </Button>
          <NoticeList notices={data} onOpen={(notice) => setOpen({ id: notice.id, notice })} />
        </>
      )}
    </section>
  );
}

interface NoticeListProps {
  notices: Announcement[];
  onOpen: (notice: Announcement) => void;
}

// Its own component so that the clock is read afresh when the editor closes: a notice posted just now reads Live.
function NoticeList({ notices, onOpen }: NoticeListProps) {
  const now = useNow(60_000).getTime();
  // The read leaves ended notices out, but one can end while the page stays open.
  const current = notices.filter((n) => !n.endsAt || Date.parse(n.endsAt) > now);
  if (current.length === 0) {
    return <EmptyState className="py-6" icon={Megaphone} title="No notices" />;
  }
  return (
    <ul className="space-y-2">
      {sortNotices(current, now).map((notice) => {
        const live = noticeState(notice, now) === 'live';
        return (
          <li key={notice.id}>
            <Card padding="sm">
              <button
                type="button"
                onClick={() => onOpen(notice)}
                className="flex min-h-11 w-full items-center gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{notice.title}</span>
                  <span className="block truncate text-caption text-muted">
                    <TimeText iso={notice.startsAt} withDay />
                    {notice.endsAt && (
                      <>
                        {' – '}
                        <TimeText iso={notice.endsAt} withDay />
                      </>
                    )}
                  </span>
                </span>
                <Pill tone={live ? 'success' : 'neutral'}>{live ? 'Live' : 'Scheduled'}</Pill>
              </button>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}
