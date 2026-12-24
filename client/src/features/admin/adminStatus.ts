import type { PillTone } from '../../components/Pill';
import type { AdminBrand, StoreWhatsApp } from '../../types/api';

export interface BrandStatus {
  label: 'Owner' | 'Invite open' | 'Invite expired' | 'No owner';
  tone: PillTone;
  needsAction: boolean;
}

export function brandStatus(brand: AdminBrand, now: number): BrandStatus {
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
