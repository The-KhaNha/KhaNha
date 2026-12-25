import type { Usual } from '../types/api';
import { request } from './api';

/** The signed-in customer's own usual items at a store, best first, with whose they are. */
export function fetchUsuals(storeId: string): Promise<{ userId: string; items: Usual[] }> {
  return request<{ userId: string; items: Usual[] }>(
    `/me/stores/${encodeURIComponent(storeId)}/usuals`,
  );
}
