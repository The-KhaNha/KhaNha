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
  return (
    <>
      <CostList storeId={store.id} />
      {!store.isTemplate && <Expenses storeId={store.id} />}
    </>
  );
}

/** A branch's expenses: the last day one may be for is today where the café is, so none is entered before its zone is known. */
function Expenses({ storeId }: { storeId: string }) {
  const t = useT();
  const zone = useStoreTimeZone(storeId);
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
  return <ExpenseList storeId={storeId} today={() => todayIn(timezone)} />;
}
