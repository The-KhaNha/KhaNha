import { formatPrice } from '../../lib/format';
import { interpolate, tr, type Translate } from '../../lib/i18n';
import type { PushField } from '../../services/manageStores';
import type { Diet, ManagedMenuItem } from '../../types/api';

export const PUSH_FIELDS: { key: PushField; label: string }[] = [
  { key: 'price', label: tr('Price') },
  { key: 'name', label: tr('Name') },
  { key: 'description', label: tr('Description') },
  { key: 'category', label: tr('Category') },
  { key: 'diet', label: tr('Veg / non-veg') },
  { key: 'photo', label: tr('Photo') },
];

export const DIET: Record<Diet, string> = {
  VEG: tr('Veg'),
  NON_VEG: tr('Non-veg'),
  EGG: tr('Egg'),
};
const shown = (field: Exclude<PushField, 'photo'>, item: ManagedMenuItem, t: Translate): string => {
  switch (field) {
    case 'price':
      return formatPrice(item.price);
    case 'diet': {
      const diet = item.diet ? DIET[item.diet] : undefined;
      return diet ? t(diet) : t('not marked');
    }
    default:
      return item[field] || t('(blank)');
  }
};

const raw = (field: Exclude<PushField, 'photo'>, item: ManagedMenuItem) =>
  field === 'price' ? item.price : (item[field] ?? null);

/**
 * What a push of `fields` from `template` will do at one branch: "Price at North Gate: ₹120 → ₹140" per field that
 * differs, "North Gate gets a new copy" when it has none, or nothing when its copy already matches. A branch older than
 * lineage may have its own item of the same name (not linked): the new copy would sit beside it, so it says so.
 */
export function pushPreview(
  template: ManagedMenuItem,
  branchName: string,
  copy: ManagedMenuItem | undefined,
  fields: PushField[],
  ownSameName = false,
  t: Translate = interpolate,
): string[] {
  if (!copy)
    return [
      ownSameName
        ? t('{branch} gets a new copy beside its own “{item}”', {
            branch: branchName,
            item: template.name,
          })
        : t('{branch} gets a new copy', { branch: branchName }),
    ];
  return PUSH_FIELDS.filter(({ key }) => fields.includes(key)).flatMap(({ key, label }) => {
    if (key === 'photo')
      return copy.imageUrl === template.imageUrl
        ? []
        : [t('Photo at {branch}: replaced', { branch: branchName })];
    // The raw values decide; `shown` only describes a difference ("(blank)" is a label, not a value).
    if (raw(key, copy) === raw(key, template)) return [];
    return [
      t('{field} at {branch}: {from} → {to}', {
        field: t(label),
        branch: branchName,
        from: shown(key, copy, t),
        to: shown(key, template, t),
      }),
    ];
  });
}
