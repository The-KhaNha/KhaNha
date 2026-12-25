import { useState } from 'react';
import { Restaurants } from '../../features/admin/Restaurants';
import { StagingTeam } from '../../features/admin/StagingTeam';

/**
 * `/admin/restaurants`: make a restaurant and hand over its owner link. Staging's team access sits at the foot (it
 * renders nothing in production) and tells the list to reload when it changes a brand's owner.
 */
export function AdminRestaurantsPage() {
  const [ownersChangedAt, setOwnersChangedAt] = useState(0);
  return (
    <div className="space-y-4">
      <Restaurants reloadSignal={ownersChangedAt} />
      <StagingTeam onOwnerChanged={() => setOwnersChangedAt(Date.now())} />
    </div>
  );
}
