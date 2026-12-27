import type {
  AdminAuditPage,
  AdminBrand,
  AdminStore,
  AdminStorePage,
  AdminStoreView,
  BrandInvite,
  FeatureFlag,
  FlagRules,
  SiteSettings,
  StagingTeam,
  StagingTeamAssignment,
  StoreStatus,
} from '../types/api';
import { request } from './api';

export async function fetchSiteSettings(): Promise<SiteSettings> {
  const { settings } = await request<{ settings: SiteSettings }>('/admin/settings');
  return settings;
}

export async function updateSiteSettings(changes: Partial<SiteSettings>): Promise<SiteSettings> {
  const { settings } = await request<{ settings: SiteSettings }>('/admin/settings', {
    method: 'PATCH',
    body: changes,
  });
  return settings;
}

export async function fetchFeatureFlags(): Promise<FeatureFlag[]> {
  const { flags } = await request<{ flags: FeatureFlag[] }>('/admin/flags');
  return flags;
}

async function patchFeatureFlag(
  key: string,
  body: { enabled: boolean } | { rules: FlagRules },
): Promise<FeatureFlag> {
  const { flag } = await request<{ flag: FeatureFlag }>(`/admin/flags/${encodeURIComponent(key)}`, {
    method: 'PATCH',
    body,
  });
  return flag;
}

/** Sends the switch alone: who the flag is limited to stays as it is. */
export const setFeatureFlag = (key: string, enabled: boolean) => patchFeatureFlag(key, { enabled });

/** Replaces all the rules (`{}` = everyone); the switch stays as it is. */
export const setFeatureFlagRules = (key: string, rules: FlagRules) =>
  patchFeatureFlag(key, { rules });

export async function fetchAdminBrands(): Promise<AdminBrand[]> {
  const { brands } = await request<{ brands: AdminBrand[] }>('/admin/brands');
  return brands;
}

export async function createBrand(body: { name: string; slug?: string }): Promise<AdminBrand> {
  const { brand } = await request<{ brand: AdminBrand }>('/admin/brands', {
    method: 'POST',
    body,
  });
  return brand;
}

/** The token is in this response only: show it once, never store it. */
/** Archives a chain with no owner once its branches are archived (409 otherwise); a repeat answers it unchanged. */
export async function archiveAdminBrand(
  brandId: string,
  body: { confirmName: string; reason: string },
): Promise<AdminBrand> {
  const { brand } = await request<{ brand: AdminBrand }>(
    `/admin/brands/${encodeURIComponent(brandId)}/archive`,
    { method: 'POST', body },
  );
  return brand;
}

export const createOwnerInvite = (brandId: string, email: string) =>
  request<{ invite: BrandInvite; token: string }>(
    `/admin/brands/${encodeURIComponent(brandId)}/invites`,
    { method: 'POST', body: { email } },
  );

export const revokeOwnerInvite = (brandId: string, inviteId: string) =>
  request<void>(
    `/admin/brands/${encodeURIComponent(brandId)}/invites/${encodeURIComponent(inviteId)}`,
    { method: 'DELETE' },
  );

/** Staging only: in production the API answers 404 NOT_FOUND. */
export const fetchStagingTeam = () => request<StagingTeam>('/admin/staging/team');

export const assignStagingTeam = (body: StagingTeamAssignment) =>
  request<void>('/admin/staging/team', { method: 'PUT', body });

export interface AuditQuery {
  entityType?: string;
  entityId?: string;
  actorId?: string;
  from?: string;
  to?: string;
  before?: number;
}

export function fetchAdminAudit(query: AuditQuery): Promise<AdminAuditPage> {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) params.set(name, String(value));
  }
  const search = params.toString();
  return request<AdminAuditPage>(`/admin/audit${search ? `?${search}` : ''}`);
}

export function fetchAdminStores(status?: StoreStatus, cursor?: number): Promise<AdminStorePage> {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (cursor !== undefined) params.set('cursor', String(cursor));
  const search = params.toString();
  return request<AdminStorePage>(`/admin/stores${search ? `?${search}` : ''}`);
}

export type StoreMove = 'suspend' | 'restore' | 'archive';

/** A repeat answers the store unchanged. */
export async function moveStore(
  storeId: string,
  move: StoreMove,
  reason: string,
): Promise<AdminStore> {
  const { store } = await request<{ store: AdminStore }>(
    `/admin/stores/${encodeURIComponent(storeId)}/${move}`,
    { method: 'POST', body: { reason } },
  );
  return store;
}

/** Each call leaves an audit row naming the admin: call it once per open, never on a poll. */
export const fetchStoreView = (storeId: string) =>
  request<AdminStoreView>(`/admin/stores/${encodeURIComponent(storeId)}/view`);
