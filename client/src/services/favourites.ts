import type { FavouriteStores } from '../types/api';
import { request } from './api';

const path = (storeId: string) => `/me/favourite-stores/${encodeURIComponent(storeId)}`;

/** The signed-in customer's My restaurants, and the stores to suggest keeping (P12.3). */
export const fetchFavouriteStores = () => request<FavouriteStores>('/me/favourite-stores');

export const addFavouriteStore = (storeId: string) =>
  request<void>(path(storeId), { method: 'PUT' });

export const removeFavouriteStore = (storeId: string) =>
  request<void>(path(storeId), { method: 'DELETE' });
