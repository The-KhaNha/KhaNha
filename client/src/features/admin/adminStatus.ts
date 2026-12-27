import type { PillTone } from '../../components/Pill';
import type { StoreMove } from '../../services/admin';
import type { AdminBrand, PublishMissing, StoreStatus, StoreWhatsApp } from '../../types/api';

interface BrandStatus {
  label: 'Owner' | 'Invite open' | 'Invite expired' | 'No owner' | 'Archived';
  tone: PillTone;
  needsAction: boolean;
}

export function brandStatus(brand: AdminBrand, now: number): BrandStatus {
  if (brand.status === 'ARCHIVED')
    return { label: 'Archived', tone: 'neutral', needsAction: false };
  if (brand.owner) return { label: 'Owner', tone: 'success', needsAction: false };
  if (!brand.invite) return { label: 'No owner', tone: 'danger', needsAction: true };
  return Date.parse(brand.invite.expiresAt) > now
    ? { label: 'Invite open', tone: 'brand', needsAction: false }
    : { label: 'Invite expired', tone: 'warning', needsAction: true };
}

/** The restaurants waiting on the admin first, then by name. */
export const sortBrands = (brands: AdminBrand[], now: number) =>
  [...brands].sort(
    (a, b) =>
      Number(brandStatus(b, now).needsAction) - Number(brandStatus(a, now).needsAction) ||
      a.name.localeCompare(b.name),
  );

const WHATSAPP_TONES: Record<StoreWhatsApp['status'], PillTone> = {
  OFF: 'neutral',
  PENDING: 'warning',
  LIVE: 'success',
};

export const whatsAppTone = (status: StoreWhatsApp['status']) => WHATSAPP_TONES[status];

/** Stores waiting for Meta first; the sort is stable, so the rest keep the served order. */
export const sortStores = <T extends Pick<StoreWhatsApp, 'status'>>(stores: readonly T[]) =>
  [...stores].sort((a, b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING'));

const STORE_STATUS: Record<StoreStatus, { label: string; tone: PillTone }> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  ACTIVE: { label: 'Live', tone: 'success' },
  SUSPENDED: { label: 'Suspended', tone: 'danger' },
  ARCHIVED: { label: 'Archived', tone: 'neutral' },
};

export const storeStatus = (status: StoreStatus) => STORE_STATUS[status];

/** What an admin may do from each status (set_store_status): archived is final, and a draft is the owner's to publish. */
const STORE_MOVES: Record<StoreStatus, StoreMove[]> = {
  DRAFT: ['archive'],
  ACTIVE: ['suspend', 'archive'],
  SUSPENDED: ['restore', 'archive'],
  ARCHIVED: [],
};

export const storeMoves = (status: StoreStatus) => STORE_MOVES[status];

/** "Ready to publish", or what it lacks ("Missing hours, menu"). */
export const readinessText = (missing: readonly PublishMissing[]) =>
  missing.length === 0 ? 'Ready to publish' : `Missing ${missing.join(', ')}`;
