import { Link } from 'react-router-dom';
import { Bell } from 'lucide-react';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import { ErrorState } from '../components/ErrorState';
import { Skeleton } from '../components/Skeleton';
import { TimeText } from '../components/TimeText';
import { useNotifications } from '../features/notifications/useNotifications';
import { cn } from '../lib/cn';

export function NotificationsPage() {
  const first = useNotifications();
  const { nextCursor, loadMore, loadingMore, moreError } = first;

  if (first.isLoading) {
    return (
      <div className="space-y-3 pt-4" aria-busy aria-label="Loading notifications">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-20 w-full rounded-card" />
        ))}
      </div>
    );
  }

  if (first.error && !first.data) {
    return (
      <ErrorState
        title="Unable to load your notifications."
        message={first.error.message}
        onRetry={first.reload}
        unreachable={first.error.isUnreachable}
        code={first.error.code}
      />
    );
  }

  const { rows } = first;
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={Bell}
        title="No notifications yet."
        description="Updates about your orders will show up here."
      />
    );
  }

  return (
    <div className="space-y-3 pt-4">
      <ul className="space-y-3">
        {rows.map((n) => (
          <li key={n.id}>
            <Link
              to={n.path}
              className="block rounded-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              <Card padding="lg" className={n.read ? undefined : 'bg-brand-50'}>
                <div className="flex items-start gap-2">
                  <p
                    className={cn(
                      'min-w-0 flex-1 wrap-anywhere',
                      n.read ? 'font-semibold' : 'font-extrabold',
                    )}
                  >
                    {n.title}
                  </p>
                  {!n.read && (
                    <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-brand-600">
                      <span className="sr-only">Unread</span>
                    </span>
                  )}
                </div>
                <p className="mt-1 text-body text-muted wrap-anywhere">{n.body}</p>
                <p className="mt-2 text-caption text-hint">
                  <TimeText iso={n.createdAt} withDay />
                </p>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
      {moreError ? (
        <ErrorState
          compact
          title="Couldn't load more notifications."
          message={moreError.message}
          onRetry={() => void loadMore()}
          retrying={loadingMore}
          unreachable={moreError.isUnreachable}
          code={moreError.code}
        />
      ) : (
        nextCursor && (
          <Button
            variant="secondary"
            fullWidth
            onClick={() => void loadMore()}
            loading={loadingMore}
          >
            Load more
          </Button>
        )
      )}
    </div>
  );
}
