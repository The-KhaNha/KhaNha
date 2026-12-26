import { ErrorState } from '../components/ErrorState';
import { Skeleton } from '../components/Skeleton';
import { CostList } from '../features/manage/CostList';
import { todayIn } from '../features/manage/costRules';
import { ExpenseList } from '../features/manage/ExpenseList';
import { useStoreTimeZone } from '../features/manage/useManage';
import { useT } from '../lib/i18n';
import type { StoreSummary } from '../types/api';

/**
 * `/manage/:storeSlug/costs` (`costs.edit`: OWNER and MANAGER): what dishes and add-ons cost, and the café's expenses.
 * A brand template has costs (its branches' defaults) and no expenses.
 */
export function ManageCostsTab({
  store,
}: {
  store: Pick<StoreSummary, 'id'> & { isTemplate?: boolean };
}) {
  const t = useT();
  // The last day a cost may start from is today where the café is, so nothing is editable before its zone is known.
  const zone = useStoreTimeZone(store.id);
  if (!zone.data)
    return zone.error ? (
      <ErrorState
        compact
        className="mt-4"
        title={t('Unable to load the costs.')}
        message={t(zone.error.message)}
        onRetry={zone.reload}
        unreachable={zone.error.isUnreachable}
      />
    ) : (
      <div className="mt-4" aria-busy aria-label={t('Loading the costs')}>
        <Skeleton className="h-24" />
      </div>
    );
  const { timezone } = zone.data;
  const today = () => todayIn(timezone);
  return (
    <>
      <CostList storeId={store.id} today={today} />
      {!store.isTemplate && <ExpenseList storeId={store.id} today={today} />}
    </>
  );
}
