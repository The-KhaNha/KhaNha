import { useAuthStore } from '../auth/authStore';
import { useStores } from '../stores/useStores';
import { pickerEntries, type PickerEntry } from './manageRules';
import { useMyBrands } from './useManage';

const NONE: PickerEntry[] = [];

/** The owner's brands as `useMyBrands` returns them: a page that already reads them passes its read in. */
export type BrandsRead = ReturnType<typeof useMyBrands>;

/**
 * Every store the signed-in account may open in the staff shell: its brands (an owner), its memberships, and for an
 * admin the public stores. Only an owner asks for the brands, and only when the page has not read them already
 * (`given`); only an admin asks for the public list.
 */
export function useStoreEntries(given?: BrandsRead) {
  const user = useAuthStore((s) => s.user);
  const owner = !!user && (user.ownedBrands ?? []).length > 0;
  const admin = user?.role === 'ADMIN';
  const own = useMyBrands(owner && !given);
  const brands = given ?? own;
  const stores = useStores(admin);
  const entries = user ? pickerEntries(user, brands.data, admin ? stores.stores : null) : NONE;
  return { user, entries, owner, admin, brands, stores };
}
