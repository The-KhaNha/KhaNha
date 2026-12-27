import { useParams } from 'react-router-dom';
import { StoreView } from '../../features/admin/StoreView';

/** `/admin/stores/:storeId`: one store's read-only support view (D8). */
export function AdminStoreViewPage() {
  const { storeId = '' } = useParams();
  // Keyed: another store's view is a fresh read (and a fresh audit row), never the last one's data.
  return <StoreView key={storeId} storeId={storeId} />;
}
