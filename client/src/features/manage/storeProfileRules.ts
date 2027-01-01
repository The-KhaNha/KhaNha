import { errorText } from '../../lib/errorText';
import { tr } from '../../lib/i18n';
import { ApiError } from '../../services/api';
import type { StoreProfileInput } from '../../services/manageStores';
import type { ManagedStore } from '../../types/api';

/**
 * The API's refusal as field errors (`details.field`), or one message for the form. Untranslated, as the server wrote
 * it: the screen draws each with `t()`, so a switch of language reaches an error already on it (`errorText`).
 */
export function fieldErrorsOf(err: unknown): {
  fields: Record<string, string>;
  form: string | null;
} {
  if (err instanceof ApiError && err.details?.field)
    return { fields: { [err.details.field]: err.message }, form: null };
  return { fields: {}, form: errorText(err) };
}

export const toProfileDraft = (s: ManagedStore) => ({
  name: s.name,
  tagline: s.tagline,
  description: s.description,
  area: s.area ?? '',
  addressLine: s.address ?? '',
  contactPhone: s.contactPhone ?? '',
  supportWhatsappNumber: s.supportWhatsappNumber ?? '',
  // Strings like the rest, so one comparison serves every field; the ids are joined by commas.
  tags: s.tags.join(','),
  lat: s.location ? String(s.location.lat) : '',
  lng: s.location ? String(s.location.lng) : '',
});
export type ProfileDraft = ReturnType<typeof toProfileDraft>;

const KEYS = [
  'name',
  'tagline',
  'description',
  'area',
  'addressLine',
  'contactPhone',
  'supportWhatsappNumber',
] as const;
const CLEARABLE: readonly string[] = [
  'area',
  'addressLine',
  'contactPhone',
  'supportWhatsappNumber',
];

/** The most cuisine tags a store may carry (server `STORE_TAGS_MAX`). */
export const TAGS_MAX = 3;

export const tagsOf = (tags: string): string[] => (tags ? tags.split(',') : []);

/**
 * The tags after a tap on `id`: taken off, or added while fewer than TAGS_MAX are chosen. An id the config no longer
 * lists is dropped, as the server would refuse it.
 */
export function toggleTag(tags: string, id: string, known: readonly string[]): string {
  const chosen = tagsOf(tags).filter((tag) => known.includes(tag));
  if (chosen.includes(id)) return chosen.filter((tag) => tag !== id).join(',');
  return (chosen.length < TAGS_MAX ? [...chosen, id] : chosen).join(',');
}

const inRange = (text: string, limit: number) =>
  text.trim() !== '' && Math.abs(Number(text)) <= limit;

/** Why the typed location cannot be sent; null when both numbers are blank or both are in range. */
export function locationProblem({ lat, lng }: Pick<ProfileDraft, 'lat' | 'lng'>): string | null {
  if (!lat.trim() && !lng.trim()) return null;
  if (inRange(lat, 90) && inRange(lng, 180)) return null;
  return tr('Enter both numbers: latitude from -90 to 90, longitude from -180 to 180.');
}

/**
 * Only what the person changed since `before` (the store as last loaded or saved, never a later refresh: a field they
 * did not touch must not overwrite someone else's change). A blank place or phone is sent as null (cleared).
 */
export function profileChanges(before: ProfileDraft, draft: ProfileDraft): StoreProfileInput {
  const changes: StoreProfileInput = {};
  for (const key of KEYS) {
    const value = draft[key].trim();
    if (value === before[key].trim()) continue;
    Object.assign(changes, { [key]: CLEARABLE.includes(key) && value === '' ? null : value });
  }
  if (draft.tags !== before.tags) changes.tags = tagsOf(draft.tags);
  const lat = draft.lat.trim();
  const lng = draft.lng.trim();
  if (lat !== before.lat || lng !== before.lng)
    changes.location = lat || lng ? { lat: Number(lat), lng: Number(lng) } : null;
  return changes;
}

/** A refreshed store into the form: fields the person has not touched take the new value; edited ones are kept. */
export function reconcileDraft(
  draft: ProfileDraft,
  before: ProfileDraft,
  next: ProfileDraft,
): ProfileDraft {
  const merged = Object.fromEntries(
    [...KEYS, 'tags' as const].map((k) => [k, draft[k] === before[k] ? next[k] : draft[k]]),
  ) as Omit<ProfileDraft, 'lat' | 'lng'>;
  // The two numbers are one place: editing either keeps both.
  const moved = draft.lat !== before.lat || draft.lng !== before.lng;
  const { lat, lng } = moved ? draft : next;
  return { ...merged, lat, lng };
}
