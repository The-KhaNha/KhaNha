import { useAuthStore } from '../auth/authStore';
import { useStores } from '../stores/useStores';
import { pickerEntries, type PickerEntry } from './manageRules';
import { useMyBrands } from './useManage';

const NONE: PickerEntry[] = [];

/**
 * Every store the signed-in account may open in the staff shell: its brands (an owner), its memberships, and for an
 * admin the public stores. Only an owner asks for the brands and only an admin for the public list.
 */
export function useStoreEntries() {
  const user = useAuthStore((s) => s.user);
  const owner = !!user && user.ownedBrands.length > 0;
  const admin = user?.role === 'ADMIN';
  const brands = useMyBrands(owner);
  const stores = useStores(admin);
  const entries = user ? pickerEntries(user, brands.data, admin ? stores.stores : null) : NONE;
  return { user, entries, owner, admin, brands, stores };
}
