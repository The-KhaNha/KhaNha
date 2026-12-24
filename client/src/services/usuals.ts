import type { Usual } from '../types/api';
import { request } from './api';

/** The signed-in customer's own usual items at a store, best first. */
export function fetchUsuals(storeId: string): Promise<{ items: Usual[] }> {
  return request<{ items: Usual[] }>(`/me/stores/${encodeURIComponent(storeId)}/usuals`);
}
