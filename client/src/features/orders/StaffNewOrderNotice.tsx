import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { ButtonLink } from '../../components/Button';
import { ErrorState } from '../../components/ErrorState';
import { useT } from '../../lib/i18n';
import { useConfig } from '../config/useConfig';
import { useStoreFeatures } from '../stores/useStores';
import { alertKnown, boardSeen } from './boardMemory';
import { alertOrders, newPlacedOrders } from './staffBoardRules';
import { useBoardOrders } from './useBoardOrders';
import { useOrderAlert } from './useOrderAlert';

/**
 * The board's order poll and alert on a staff page that is not the board (the chats): a new order still chimes, and a
 * link back to the board says so. Mount with `key={storeId}`.
 */
export function StaffNewOrderNotice({ storeId, board }: { storeId: string; board: string }) {
  const t = useT();
  const { polling } = useConfig();
  const {
    features,
    failed,
    retry: retryFeatures,
  } = useStoreFeatures(storeId, polling.staffBoardMs);
  const { orders, live, runsLoading, error, retry } = useBoardOrders(
    storeId,
    features?.order_windows === true,
  );
  // Until the store's flags are known a waiting pre-order cannot be told from a live order.
  const watched = features ? alertOrders(orders, live, runsLoading) : null;
  // What the board's lanes last held; opened here first, the first answer.
  const [known, setKnown] = useState(() => alertKnown.get(storeId) ?? null);
  if (!known && watched) setKnown(new Set(watched.map((o) => o.id)));
  useOrderAlert(watched, storeId);
  // Opened here first: the board must still flash what arrives before it is shown.
  useEffect(() => {
    if (orders && !boardSeen.has(storeId)) boardSeen.set(storeId, new Set(orders.map((o) => o.id)));
  }, [orders, storeId]);
  // Without the flags nothing is watched, whatever the orders poll says.
  const failure = failed ?? error;
  const arrived = watched ? newPlacedOrders(known, watched).length > 0 : false;

  return (
    <>
      <div role="status">
        {arrived && (
          <ButtonLink
            fullWidth
            wrap
            to={board}
            iconLeft={<Bell className="h-4 w-4 shrink-0" aria-hidden />}
          >
            {t('New order: open the board')}
          </ButtonLink>
        )}
      </div>
      {failure && (
        <ErrorState
          compact
          title={t("Can't check for new orders")}
          message={failure.message}
          onRetry={failed ? retryFeatures : retry}
          unreachable={failure.isUnreachable}
        />
      )}
    </>
  );
}
