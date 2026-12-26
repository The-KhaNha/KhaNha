import { describe, expect, it } from 'vitest';
import type { AdminBrand } from '../../types/api';
import {
  brandStatus,
  readinessText,
  sortBrands,
  sortStores,
  storeMoves,
  storeStatus,
  whatsAppTone,
} from './adminStatus';

const now = Date.parse('2026-12-01T12:00:00Z');
const invite = (expiresAt: string) => ({ id: 'i', email: 'o@x.test', expiresAt, createdAt: '' });
const brand = (over: Partial<AdminBrand>): AdminBrand => ({
  id: 'b',
  name: 'B',
  slug: 'b',
  createdAt: '',
  status: 'ACTIVE',
  branchCount: 1,
  owner: null,
  invite: null,
  ...over,
});
const owner = { id: 'u', name: 'O', email: 'o@x.test' };

describe('brandStatus', () => {
  it('reads an owner as settled', () => {
    expect(brandStatus(brand({ owner }), now)).toEqual({
      label: 'Owner',
      tone: 'success',
      needsAction: false,
    });
  });

  it('reads an invite still in time as open', () => {
    expect(brandStatus(brand({ invite: invite('2026-12-01T12:00:01Z') }), now)).toEqual({
      label: 'Invite open',
      tone: 'brand',
      needsAction: false,
    });
  });

  it('counts an invite expiring exactly now as expired', () => {
    expect(brandStatus(brand({ invite: invite('2026-12-01T12:00:00Z') }), now)).toEqual({
      label: 'Invite expired',
      tone: 'warning',
      needsAction: true,
    });
  });

  it('reads an archived chain as archived, needing nothing, whoever owns it', () => {
    expect(brandStatus(brand({ status: 'ARCHIVED' }), now)).toEqual({
      label: 'Archived',
      tone: 'neutral',
      needsAction: false,
    });
  });

  it('flags a brand with no owner and no invite', () => {
    expect(brandStatus(brand({}), now)).toEqual({
      label: 'No owner',
      tone: 'danger',
      needsAction: true,
    });
  });
});

it('sorts brands needing action first, then by name', () => {
  const rows = [
    brand({ name: 'Alpha', owner }),
    brand({ name: 'Zed', invite: invite('2000-01-01T00:00:00Z') }),
    brand({ name: 'Mid' }),
  ];
  expect(sortBrands(rows, now).map((b) => b.name)).toEqual(['Mid', 'Zed', 'Alpha']);
});

it('tones each WhatsApp state and puts pending stores first, the rest as served', () => {
  expect((['OFF', 'PENDING', 'LIVE'] as const).map(whatsAppTone)).toEqual([
    'neutral',
    'warning',
    'success',
  ]);
  const rows = [{ status: 'LIVE' }, { status: 'OFF' }, { status: 'PENDING' }] as const;
  expect(sortStores(rows).map((r) => r.status)).toEqual(['PENDING', 'LIVE', 'OFF']);
});

describe('store status (P7.4)', () => {
  it('offers only the moves set_store_status allows: archived is final, a draft only archives', () => {
    expect(storeMoves('ACTIVE')).toEqual(['suspend', 'archive']);
    expect(storeMoves('SUSPENDED')).toEqual(['restore', 'archive']);
    expect(storeMoves('DRAFT')).toEqual(['archive']);
    expect(storeMoves('ARCHIVED')).toEqual([]);
  });

  it('labels a suspended store as danger and says what a store lacks', () => {
    expect(storeStatus('SUSPENDED')).toEqual({ label: 'Suspended', tone: 'danger' });
    expect(readinessText([])).toBe('Ready to publish');
    expect(readinessText(['hours', 'menu'])).toBe('Missing hours, menu');
  });
});
